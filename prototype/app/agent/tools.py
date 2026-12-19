from datetime import date, timedelta
from typing import Any

from sqlalchemy.orm import Session

from app.core.timezone import format_inr, today_ist
from app.models.db_models import (
    CashCollection,
    Customer,
    Delivery,
    Dispute,
    Invoice,
    Merchant,
    OrderChangeRequest,
    Payment,
    Subscription,
    SubscriptionPlan,
)
from app.models.enums import ApprovalStatus, ChangeRequestType, DeliveryStatus, PaymentStatus, SubscriptionStatus
from app.services.audit import record_audit
from app.services.billing import get_customer_outstanding_summary, get_or_create_monthly_invoice
from app.services.cash import create_pending_cash_collection
from app.services.delivery import handle_customer_delivery_confirmation
from app.services.dispute import open_delivery_dispute
from app.services.orders import (
    check_modification_cutoff,
    create_subscription_for_customer,
    get_or_create_delivery_for_date,
    submit_change_request,
)
from app.services.payment import generate_payment_link_for_invoice


def get_customer_details(db: Session, *, merchant_id: str, phone: str) -> dict[str, Any] | None:
    cust = (
        db.query(Customer)
        .filter(Customer.merchant_id == merchant_id, Customer.phone == phone)
        .first()
    )
    if not cust:
        return None
    return {
        "id": cust.id,
        "name": cust.name,
        "phone": cust.phone,
        "address": cust.address,
        "preferred_payment_mode": cust.preferred_payment_mode,
        "advance_balance_paise": cust.advance_balance_paise,
        "is_onboarded": cust.is_onboarded,
    }


def get_active_subscription(db: Session, *, merchant_id: str, customer_id: str) -> dict[str, Any] | None:
    sub = (
        db.query(Subscription)
        .filter(
            Subscription.merchant_id == merchant_id,
            Subscription.customer_id == customer_id,
            Subscription.status.in_([SubscriptionStatus.ACTIVE.value, SubscriptionStatus.PAUSED.value]),
        )
        .order_by(Subscription.created_at.desc())
        .first()
    )
    if not sub:
        return None
    plan = db.query(SubscriptionPlan).filter(SubscriptionPlan.id == sub.plan_id).one()
    return {
        "subscription_id": sub.id,
        "plan_id": plan.id,
        "plan_name": plan.name,
        "meal_slot": plan.meal_slot,
        "price_paise": plan.price_paise,
        "delivery_days": plan.delivery_days,
        "delivery_time": plan.delivery_time,
        "modification_cutoff_time": plan.modification_cutoff_time,
        "default_quantity": sub.default_quantity,
        "status": sub.status,
    }


def list_available_plans(db: Session, *, merchant_id: str) -> list[dict[str, Any]]:
    plans = (
        db.query(SubscriptionPlan)
        .filter(SubscriptionPlan.merchant_id == merchant_id, SubscriptionPlan.is_active.is_(True))
        .all()
    )
    return [
        {
            "id": p.id,
            "name": p.name,
            "meal_slot": p.meal_slot,
            "price_paise": p.price_paise,
            "delivery_days": p.delivery_days,
            "delivery_time": p.delivery_time,
            "modification_cutoff_time": p.modification_cutoff_time,
            "billing_cycle": p.billing_cycle,
            "billing_type": p.billing_type,
        }
        for p in plans
    ]


def create_subscription_tool(
    db: Session,
    *,
    merchant_id: str,
    customer_phone: str,
    name: str,
    address: str,
    plan_id: str,
    start_date: date,
    default_quantity: int = 1,
    preferred_payment_mode: str = "UPI",
) -> dict[str, Any]:
    merchant = db.query(Merchant).filter(Merchant.id == merchant_id).one()
    plan = (
        db.query(SubscriptionPlan)
        .filter(SubscriptionPlan.id == plan_id, SubscriptionPlan.merchant_id == merchant_id)
        .one()
    )
    cust = (
        db.query(Customer)
        .filter(Customer.merchant_id == merchant_id, Customer.phone == customer_phone)
        .first()
    )
    if not cust:
        cust = Customer(
            merchant_id=merchant_id,
            name=name,
            phone=customer_phone,
            address=address,
            preferred_payment_mode=preferred_payment_mode,
            is_onboarded=True,
        )
        db.add(cust)
        db.flush()
    else:
        cust.name = name
        cust.address = address
        cust.preferred_payment_mode = preferred_payment_mode
        cust.is_onboarded = True
        db.flush()

    sub = create_subscription_for_customer(
        db,
        merchant=merchant,
        customer=cust,
        plan=plan,
        default_quantity=default_quantity,
        start_date=start_date,
    )
    return {
        "customer_id": cust.id,
        "subscription_id": sub.id,
        "plan_name": plan.name,
        "price_paise": plan.price_paise,
        "default_quantity": default_quantity,
        "start_date": start_date.isoformat(),
    }


def get_upcoming_deliveries(db: Session, *, merchant_id: str, customer_id: str, limit: int = 7) -> list[dict[str, Any]]:
    today = today_ist()
    rows = (
        db.query(Delivery)
        .filter(
            Delivery.merchant_id == merchant_id,
            Delivery.customer_id == customer_id,
            Delivery.delivery_date >= today,
        )
        .order_by(Delivery.delivery_date.asc())
        .limit(limit)
        .all()
    )
    return [
        {
            "delivery_id": d.id,
            "date": d.delivery_date.isoformat(),
            "day": d.delivery_date.strftime("%A"),
            "meal_slot": d.meal_slot,
            "planned_quantity": d.planned_quantity,
            "status": d.status,
        }
        for d in rows
    ]


def request_quantity_change(
    db: Session,
    *,
    merchant_id: str,
    customer_id: str,
    subscription_id: str,
    target_date: date,
    new_quantity: int,
    reason: str = "Customer requested via WhatsApp",
) -> dict[str, Any]:
    sub = db.query(Subscription).filter(Subscription.id == subscription_id, Subscription.merchant_id == merchant_id).one()
    plan = db.query(SubscriptionPlan).filter(SubscriptionPlan.id == sub.plan_id).one()

    allowed, err = check_modification_cutoff(plan, target_date)
    if not allowed:
        return {"ok": False, "cutoff_violation": True, "error": err}

    if target_date.weekday() not in set(plan.delivery_days or [0, 1, 2, 3, 4]):
        return {
            "ok": False,
            "error": f"{target_date.strftime('%A')} is not a scheduled delivery day for {plan.name}.",
        }

    req = submit_change_request(
        db,
        subscription=sub,
        plan=plan,
        request_type=ChangeRequestType.QUANTITY_CHANGE.value,
        target_date=target_date,
        requested_quantity=new_quantity,
        reason=reason,
    )
    return {
        "ok": True,
        "request_id": req.id,
        "target_date": target_date.isoformat(),
        "original_quantity": req.original_quantity,
        "requested_quantity": req.requested_quantity,
        "status": req.status,
        "estimated_cost_paise": req.requested_quantity * plan.price_paise,
    }


def skip_delivery_tool(
    db: Session,
    *,
    merchant_id: str,
    subscription_id: str,
    target_date: date,
    reason: str = "Customer requested skip via WhatsApp",
) -> dict[str, Any]:
    sub = db.query(Subscription).filter(Subscription.id == subscription_id, Subscription.merchant_id == merchant_id).one()
    plan = db.query(SubscriptionPlan).filter(SubscriptionPlan.id == sub.plan_id).one()

    allowed, err = check_modification_cutoff(plan, target_date)
    if not allowed:
        return {"ok": False, "cutoff_violation": True, "error": err}

    req = submit_change_request(
        db,
        subscription=sub,
        plan=plan,
        request_type=ChangeRequestType.SKIP.value,
        target_date=target_date,
        requested_quantity=0,
        reason=reason,
    )
    return {
        "ok": True,
        "request_id": req.id,
        "target_date": target_date.isoformat(),
        "status": req.status,
    }


def pause_subscription_tool(
    db: Session,
    *,
    merchant_id: str,
    subscription_id: str,
    start_date: date,
    end_date: date | None = None,
    reason: str = "Customer travelling / out of station",
) -> dict[str, Any]:
    sub = db.query(Subscription).filter(Subscription.id == subscription_id, Subscription.merchant_id == merchant_id).one()
    plan = db.query(SubscriptionPlan).filter(SubscriptionPlan.id == sub.plan_id).one()
    req = submit_change_request(
        db,
        subscription=sub,
        plan=plan,
        request_type=ChangeRequestType.PAUSE.value,
        target_date=start_date,
        end_date=end_date,
        requested_quantity=0,
        reason=reason,
    )
    return {
        "ok": True,
        "request_id": req.id,
        "start_date": start_date.isoformat(),
        "end_date": end_date.isoformat() if end_date else None,
        "status": req.status,
    }


def resume_subscription_tool(
    db: Session,
    *,
    merchant_id: str,
    subscription_id: str,
    resume_date: date,
    reason: str = "Customer requested resume via WhatsApp",
) -> dict[str, Any]:
    sub = db.query(Subscription).filter(Subscription.id == subscription_id, Subscription.merchant_id == merchant_id).one()
    plan = db.query(SubscriptionPlan).filter(SubscriptionPlan.id == sub.plan_id).one()
    req = submit_change_request(
        db,
        subscription=sub,
        plan=plan,
        request_type=ChangeRequestType.RESUME.value,
        target_date=resume_date,
        requested_quantity=sub.default_quantity,
        reason=reason,
    )
    return {
        "ok": True,
        "request_id": req.id,
        "resume_date": resume_date.isoformat(),
        "status": req.status,
    }


def get_invoice_tool(db: Session, *, merchant_id: str, customer_id: str) -> dict[str, Any]:
    inv = get_or_create_monthly_invoice(db, merchant_id=merchant_id, customer_id=customer_id)
    return {
        "invoice_id": inv.id,
        "invoice_number": inv.invoice_number,
        "billing_period": inv.billing_period,
        "subtotal_paise": inv.subtotal_paise,
        "advance_applied_paise": inv.advance_applied_paise,
        "credit_paise": inv.credit_paise,
        "disputed_hold_paise": inv.disputed_hold_paise,
        "total_payable_paise": inv.total_payable_paise,
        "paid_paise": inv.paid_paise,
        "outstanding_paise": inv.outstanding_paise,
        "status": inv.status,
    }


def get_outstanding_balance_tool(db: Session, *, merchant_id: str, customer_id: str) -> dict[str, Any]:
    return get_customer_outstanding_summary(db, merchant_id=merchant_id, customer_id=customer_id)


async def create_dispute_tool(
    db: Session,
    *,
    merchant_id: str,
    customer_id: str,
    target_date: date | None,
    received_quantity: int,
    complaint: str,
) -> dict[str, Any]:
    delivery = None
    if target_date is not None:
        delivery = (
            db.query(Delivery)
            .filter(
                Delivery.merchant_id == merchant_id,
                Delivery.customer_id == customer_id,
                Delivery.delivery_date == target_date,
            )
            .first()
        )
    if not delivery:
        # Prefer the most recent delivery marked delivered by rider (awaiting customer confirmation)
        delivery = (
            db.query(Delivery)
            .filter(
                Delivery.merchant_id == merchant_id,
                Delivery.customer_id == customer_id,
                Delivery.status == DeliveryStatus.RIDER_REPORTED_DELIVERED.value,
            )
            .order_by(Delivery.rider_reported_at.desc(), Delivery.delivery_date.desc())
            .first()
        )
    if not delivery:
        delivery = (
            db.query(Delivery)
            .filter(
                Delivery.merchant_id == merchant_id,
                Delivery.customer_id == customer_id,
                Delivery.delivery_date <= today_ist(),
                Delivery.status.notin_(
                    [DeliveryStatus.SKIPPED.value, DeliveryStatus.CANCELLED.value, DeliveryStatus.RESCHEDULED.value]
                ),
            )
            .order_by(Delivery.delivery_date.desc())
            .first()
        )
    if not delivery:
        return {"ok": False, "error": "No recent delivery found to dispute."}

    dispute = await open_delivery_dispute(
        db,
        delivery=delivery,
        customer_claimed_quantity=received_quantity,
        complaint=complaint,
    )
    return {
        "ok": True,
        "dispute_id": dispute.id,
        "delivery_id": delivery.id,
        "delivery_date": delivery.delivery_date.isoformat(),
        "ordered_quantity": dispute.ordered_quantity,
        "customer_claimed_quantity": dispute.customer_claimed_quantity,
        "disputed_amount_paise": dispute.disputed_amount_paise,
        "status": dispute.status,
    }


def check_dispute_status_tool(db: Session, *, merchant_id: str, customer_id: str) -> dict[str, Any]:
    dispute = (
        db.query(Dispute)
        .filter(Dispute.merchant_id == merchant_id, Dispute.customer_id == customer_id)
        .order_by(Dispute.created_at.desc())
        .first()
    )
    if not dispute:
        return {"found": False}
    return {
        "found": True,
        "dispute_id": dispute.id,
        "status": dispute.status,
        "disputed_amount_paise": dispute.disputed_amount_paise,
        "resolution_action": dispute.resolution_action,
        "resolution_note": dispute.resolution_note,
    }


def request_cash_collection_tool(db: Session, *, merchant_id: str, customer_id: str) -> dict[str, Any]:
    inv = get_or_create_monthly_invoice(db, merchant_id=merchant_id, customer_id=customer_id)
    amt = inv.outstanding_paise
    if amt <= 0:
        return {"ok": False, "error": "You have ₹0 outstanding balance right now."}
    cc = create_pending_cash_collection(
        db,
        merchant_id=merchant_id,
        customer_id=customer_id,
        expected_amount_paise=amt,
        invoice_id=inv.id,
        notes="Customer requested cash collection via WhatsApp",
    )
    return {
        "ok": True,
        "cash_collection_id": cc.id,
        "expected_amount_paise": amt,
        "invoice_number": inv.invoice_number,
        "collector_name": cc.collector_name,
    }


def generate_payment_link_tool(db: Session, *, merchant_id: str, customer_id: str, invoice_id: str | None = None) -> dict[str, Any]:
    if invoice_id:
        inv = db.query(Invoice).filter(Invoice.id == invoice_id, Invoice.merchant_id == merchant_id).one()
    else:
        inv = get_or_create_monthly_invoice(db, merchant_id=merchant_id, customer_id=customer_id)
    return generate_payment_link_for_invoice(db, invoice=inv, channel="PAYTM_UPI")


def escalate_to_merchant_tool(
    db: Session,
    *,
    merchant_id: str,
    customer_id: str,
    subscription_id: str | None,
    summary_text: str,
) -> dict[str, Any]:
    if subscription_id:
        req = OrderChangeRequest(
            merchant_id=merchant_id,
            customer_id=customer_id,
            subscription_id=subscription_id,
            request_type=ChangeRequestType.ESCALATION.value,
            target_date=today_ist(),
            original_quantity=0,
            requested_quantity=0,
            reason=summary_text,
            status=ApprovalStatus.PENDING.value,
        )
        db.add(req)
        db.flush()
        esc_id = req.id
    else:
        esc_id = f"esc_{customer_id}"

    record_audit(
        db,
        merchant_id=merchant_id,
        actor_type="AI_AGENT",
        actor_id="hisaab_agent",
        action="ESCALATED_TO_MERCHANT",
        entity_type="customer",
        entity_id=customer_id,
        summary=f"Escalated to merchant: {summary_text}",
        details={"reference_id": esc_id},
    )
    return {"ok": True, "escalation_id": esc_id}


async def confirm_delivery_tool(
    db: Session,
    *,
    merchant_id: str,
    delivery_id: str,
    outcome: str,
    received_quantity: int | None = None,
    complaint: str | None = None,
) -> dict[str, Any]:
    delivery = db.query(Delivery).filter(Delivery.id == delivery_id, Delivery.merchant_id == merchant_id).one()
    return await handle_customer_delivery_confirmation(
        db,
        delivery=delivery,
        outcome=outcome,
        received_quantity=received_quantity,
        complaint=complaint,
    )


def get_customer_payment_history_tool(db: Session, *, merchant_id: str, customer_id: str) -> list[dict[str, Any]]:
    """Read-only fetch of verified & pending payments scoped strictly to one customer."""
    rows = (
        db.query(Payment)
        .filter(Payment.merchant_id == merchant_id, Payment.customer_id == customer_id)
        .order_by(Payment.created_at.desc())
        .limit(10)
        .all()
    )
    return [
        {
            "payment_reference": p.payment_reference,
            "transaction_id": p.provider_transaction_id,
            "channel": p.payment_channel,
            "mode": p.mode,
            "amount_paise": p.amount_paise,
            "amount_inr": format_inr(p.amount_paise),
            "status": p.status,
            "date": (p.verified_at or p.created_at).date().isoformat(),
        }
        for p in rows
    ]


def get_customer_readonly_snapshot(db: Session, *, merchant_id: str, customer_id: str) -> dict[str, Any]:
    """Build a complete, strictly customer-isolated read-only snapshot from the database."""
    cust = (
        db.query(Customer)
        .filter(Customer.merchant_id == merchant_id, Customer.id == customer_id)
        .one()
    )
    sub_info = get_active_subscription(db, merchant_id=merchant_id, customer_id=customer_id)
    invoice_info = get_invoice_tool(db, merchant_id=merchant_id, customer_id=customer_id)
    daily_invoices = (
        db.query(Invoice)
        .filter(
            Invoice.merchant_id == merchant_id,
            Invoice.customer_id == customer_id,
            Invoice.scope == "DAILY",
        )
        .order_by(Invoice.created_at.desc())
        .limit(3)
        .all()
    )
    payments = get_customer_payment_history_tool(db, merchant_id=merchant_id, customer_id=customer_id)
    upcoming = get_upcoming_deliveries(db, merchant_id=merchant_id, customer_id=customer_id, limit=5)

    month_prefix = today_ist().strftime("%Y-%m")
    year, month = map(int, month_prefix.split("-"))
    month_start = date(year, month, 1)
    next_month = date(year + 1, 1, 1) if month == 12 else date(year, month + 1, 1)
    month_deliveries = (
        db.query(Delivery)
        .filter(
            Delivery.merchant_id == merchant_id,
            Delivery.customer_id == customer_id,
            Delivery.delivery_date >= month_start,
            Delivery.delivery_date < next_month,
        )
        .all()
    )
    pending_requests = (
        db.query(OrderChangeRequest)
        .filter(
            OrderChangeRequest.merchant_id == merchant_id,
            OrderChangeRequest.customer_id == customer_id,
            OrderChangeRequest.status == ApprovalStatus.PENDING.value,
        )
        .all()
    )
    pending_cash = (
        db.query(CashCollection)
        .filter(
            CashCollection.merchant_id == merchant_id,
            CashCollection.customer_id == customer_id,
            CashCollection.status.in_(["PENDING", "COLLECTED_BY_RIDER"]),
        )
        .all()
    )
    disputes = (
        db.query(Dispute)
        .filter(Dispute.merchant_id == merchant_id, Dispute.customer_id == customer_id)
        .order_by(Dispute.created_at.desc())
        .limit(3)
        .all()
    )

    return {
        "customer": {
            "name": cust.name,
            "address": cust.address,
            "preferred_payment_mode": cust.preferred_payment_mode,
            "advance_balance_paise": cust.advance_balance_paise,
            "advance_balance_inr": format_inr(cust.advance_balance_paise),
        },
        "subscription": sub_info,
        "monthly_invoice": {
            **invoice_info,
            "subtotal_inr": format_inr(invoice_info["subtotal_paise"]),
            "advance_applied_inr": format_inr(invoice_info["advance_applied_paise"]),
            "credit_inr": format_inr(invoice_info["credit_paise"]),
            "disputed_hold_inr": format_inr(invoice_info["disputed_hold_paise"]),
            "paid_inr": format_inr(invoice_info["paid_paise"]),
            "outstanding_inr": format_inr(invoice_info["outstanding_paise"]),
        },
        "daily_invoices": [
            {
                "invoice_number": di.invoice_number,
                "date": di.billing_period,
                "total_payable_inr": format_inr(di.total_payable_paise),
                "outstanding_inr": format_inr(di.outstanding_paise),
                "status": di.status,
            }
            for di in daily_invoices
        ],
        "month_delivery_stats": {
            "total_scheduled_meals": sum(
                d.planned_quantity
                for d in month_deliveries
                if d.status not in (DeliveryStatus.SKIPPED.value, DeliveryStatus.CANCELLED.value, DeliveryStatus.RESCHEDULED.value)
            ),
            "billable_meals": sum(
                d.billable_quantity
                for d in month_deliveries
                if d.status not in (DeliveryStatus.SKIPPED.value, DeliveryStatus.CANCELLED.value, DeliveryStatus.RESCHEDULED.value)
            ),
            "skipped_days": sum(1 for d in month_deliveries if d.status == DeliveryStatus.SKIPPED.value),
            "confirmed_delivered_days": sum(1 for d in month_deliveries if d.status in (DeliveryStatus.CUSTOMER_CONFIRMED.value, DeliveryStatus.RESOLVED.value)),
        },
        "upcoming_deliveries": upcoming,
        "recent_payments": payments,
        "pending_cash_collections": [
            {"expected_inr": format_inr(c.expected_amount_paise), "status": c.status, "collector": c.collector_name}
            for c in pending_cash
        ],
        "pending_change_requests": [
            {"type": r.request_type, "date": r.target_date.isoformat(), "requested_qty": r.requested_quantity}
            for r in pending_requests
        ],
        "disputes": [
            {
                "status": d.status,
                "ordered_qty": d.ordered_quantity,
                "customer_claimed_qty": d.customer_claimed_quantity,
                "disputed_amount_inr": format_inr(d.disputed_amount_paise),
                "resolution_action": d.resolution_action,
            }
            for d in disputes
        ],
    }
