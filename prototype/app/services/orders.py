from datetime import date, timedelta

from sqlalchemy.orm import Session

from app.core.timezone import format_inr, now_ist, parse_hhmm, today_ist
from app.models.db_models import (
    Customer,
    Delivery,
    Merchant,
    OrderChangeRequest,
    Subscription,
    SubscriptionPlan,
)
from app.models.enums import ApprovalStatus, ChangeRequestType, DeliveryStatus, SubscriptionStatus
from app.services.audit import record_audit
from app.services.billing import sync_customer_invoices_for_date
from app.services.whatsapp_client import send_whatsapp_outbound


def generate_deliveries_for_subscription(
    db: Session,
    *,
    subscription: Subscription,
    plan: SubscriptionPlan,
    start_from: date | None = None,
    days_ahead: int = 21,
) -> list[Delivery]:
    start = max(start_from or subscription.start_date, subscription.start_date)
    created: list[Delivery] = []
    allowed_days = set(plan.delivery_days or [0, 1, 2, 3, 4])

    for offset in range(days_ahead):
        d = start + timedelta(days=offset)
        if d.weekday() not in allowed_days:
            continue
        if subscription.status == SubscriptionStatus.PAUSED.value:
            if subscription.paused_from and (subscription.paused_until is None or d <= subscription.paused_until):
                if d >= subscription.paused_from:
                    continue

        existing = (
            db.query(Delivery)
            .filter(
                Delivery.subscription_id == subscription.id,
                Delivery.delivery_date == d,
                Delivery.meal_slot == plan.meal_slot,
            )
            .first()
        )
        if existing:
            continue

        delivery = Delivery(
            merchant_id=subscription.merchant_id,
            customer_id=subscription.customer_id,
            subscription_id=subscription.id,
            delivery_date=d,
            meal_slot=plan.meal_slot,
            planned_quantity=subscription.default_quantity,
            unit_price_paise=plan.price_paise,
            billable_quantity=subscription.default_quantity,
            status=DeliveryStatus.SCHEDULED.value,
        )
        db.add(delivery)
        created.append(delivery)

    db.flush()
    return created


def check_modification_cutoff(plan: SubscriptionPlan, target_date: date) -> tuple[bool, str | None]:
    now = now_ist()
    today = now.date()
    if target_date < today:
        return False, f"Cannot modify past delivery date {target_date.isoformat()}."
    if target_date == today:
        cutoff = parse_hhmm(plan.modification_cutoff_time)
        if now.time() > cutoff:
            return False, (
                f"Today's modification cutoff ({plan.modification_cutoff_time} IST) has already passed. "
                "I can escalate this as an exception request to the merchant."
            )
    return True, None


def get_or_create_delivery_for_date(
    db: Session,
    *,
    subscription: Subscription,
    plan: SubscriptionPlan,
    target_date: date,
) -> Delivery:
    delivery = (
        db.query(Delivery)
        .filter(
            Delivery.subscription_id == subscription.id,
            Delivery.delivery_date == target_date,
            Delivery.meal_slot == plan.meal_slot,
        )
        .first()
    )
    if delivery:
        return delivery

    delivery = Delivery(
        merchant_id=subscription.merchant_id,
        customer_id=subscription.customer_id,
        subscription_id=subscription.id,
        delivery_date=target_date,
        meal_slot=plan.meal_slot,
        planned_quantity=subscription.default_quantity,
        unit_price_paise=plan.price_paise,
        billable_quantity=subscription.default_quantity,
        status=DeliveryStatus.SCHEDULED.value,
    )
    db.add(delivery)
    db.flush()
    return delivery


def create_subscription_for_customer(
    db: Session,
    *,
    merchant: Merchant,
    customer: Customer,
    plan: SubscriptionPlan,
    default_quantity: int,
    start_date: date,
) -> Subscription:
    sub = Subscription(
        merchant_id=merchant.id,
        customer_id=customer.id,
        plan_id=plan.id,
        default_quantity=default_quantity,
        start_date=start_date,
        status=SubscriptionStatus.ACTIVE.value,
    )
    db.add(sub)
    db.flush()
    generate_deliveries_for_subscription(db, subscription=sub, plan=plan, start_from=start_date)

    record_audit(
        db,
        merchant_id=merchant.id,
        actor_type="AI_AGENT",
        actor_id="hisaab_agent",
        action="SUBSCRIPTION_CREATED",
        entity_type="subscription",
        entity_id=sub.id,
        summary=f"Onboarded {customer.name} on {plan.name} ({default_quantity} {plan.meal_slot}/day from {start_date.isoformat()}).",
        details={"plan_id": plan.id, "default_quantity": default_quantity},
    )
    return sub


def submit_change_request(
    db: Session,
    *,
    subscription: Subscription,
    plan: SubscriptionPlan,
    request_type: str,
    target_date: date,
    requested_quantity: int,
    reason: str,
    end_date: date | None = None,
) -> OrderChangeRequest:
    delivery = None
    original_qty = subscription.default_quantity
    if request_type in (ChangeRequestType.QUANTITY_CHANGE.value, ChangeRequestType.SKIP.value):
        delivery = get_or_create_delivery_for_date(
            db,
            subscription=subscription,
            plan=plan,
            target_date=target_date,
        )
        original_qty = delivery.planned_quantity

    req = OrderChangeRequest(
        merchant_id=subscription.merchant_id,
        customer_id=subscription.customer_id,
        subscription_id=subscription.id,
        delivery_id=delivery.id if delivery else None,
        request_type=request_type,
        target_date=target_date,
        end_date=end_date,
        original_quantity=original_qty,
        requested_quantity=requested_quantity,
        reason=reason,
        status=ApprovalStatus.PENDING.value,
    )
    db.add(req)
    db.flush()

    customer = db.query(Customer).filter(Customer.id == subscription.customer_id).one()
    record_audit(
        db,
        merchant_id=subscription.merchant_id,
        actor_type="AI_AGENT",
        actor_id="hisaab_agent",
        action="ORDER_CHANGE_REQUEST_CREATED",
        entity_type="order_change_request",
        entity_id=req.id,
        summary=(
            f"Pending {request_type} request for {customer.name} on {target_date.isoformat()}: "
            f"{original_qty} -> {requested_quantity} ({reason})"
        ),
        details={"target_date": target_date.isoformat(), "requested_quantity": requested_quantity},
    )
    return req


async def decide_change_request(
    db: Session,
    *,
    req: OrderChangeRequest,
    approve: bool,
    merchant_note: str = "",
) -> OrderChangeRequest:
    if req.status != ApprovalStatus.PENDING.value:
        return req

    customer = db.query(Customer).filter(Customer.id == req.customer_id).one()
    sub = db.query(Subscription).filter(Subscription.id == req.subscription_id).one()
    plan = db.query(SubscriptionPlan).filter(SubscriptionPlan.id == sub.plan_id).one()

    req.decided_at = now_ist()
    req.merchant_note = merchant_note or ("Approved by merchant" if approve else "Rejected by merchant")

    if not approve:
        req.status = ApprovalStatus.REJECTED.value
        db.flush()
        record_audit(
            db,
            merchant_id=req.merchant_id,
            actor_type="MERCHANT",
            actor_id="merchant",
            action="ORDER_CHANGE_REJECTED",
            entity_type="order_change_request",
            entity_id=req.id,
            summary=f"Rejected {req.request_type} for {customer.name} on {req.target_date.isoformat()}.",
            details={"merchant_note": req.merchant_note},
        )
        await send_whatsapp_outbound(
            db,
            merchant_id=req.merchant_id,
            customer_phone=customer.phone,
            customer_id=customer.id,
            text=(
                f"Update from merchant: Your request for {req.target_date.isoformat()} could not be approved. "
                f"{req.merchant_note}"
            ),
        )
        return req

    req.status = ApprovalStatus.APPROVED.value

    if req.request_type == ChangeRequestType.QUANTITY_CHANGE.value:
        delivery = (
            db.query(Delivery).filter(Delivery.id == req.delivery_id).first()
            if req.delivery_id
            else get_or_create_delivery_for_date(db, subscription=sub, plan=plan, target_date=req.target_date)
        )
        delivery.planned_quantity = req.requested_quantity
        delivery.billable_quantity = req.requested_quantity
        delivery.status = DeliveryStatus.ACCEPTED.value
        delivery.notes = f"Approved quantity change to {req.requested_quantity}"
        req.delivery_id = delivery.id
        db.flush()
        sync_customer_invoices_for_date(
            db, merchant_id=req.merchant_id, customer_id=req.customer_id, target_date=req.target_date
        )
        notify_text = (
            f"Approved! Your {req.target_date.strftime('%A (%d %b)')} {plan.meal_slot} order is updated to "
            f"{req.requested_quantity} meals ({format_inr(req.requested_quantity * plan.price_paise)})."
        )

    elif req.request_type == ChangeRequestType.SKIP.value:
        delivery = (
            db.query(Delivery).filter(Delivery.id == req.delivery_id).first()
            if req.delivery_id
            else get_or_create_delivery_for_date(db, subscription=sub, plan=plan, target_date=req.target_date)
        )
        delivery.planned_quantity = 0
        delivery.billable_quantity = 0
        delivery.status = DeliveryStatus.SKIPPED.value
        delivery.notes = "Approved skip"
        req.delivery_id = delivery.id
        db.flush()
        sync_customer_invoices_for_date(
            db, merchant_id=req.merchant_id, customer_id=req.customer_id, target_date=req.target_date
        )
        notify_text = f"Approved! Your {req.target_date.strftime('%A (%d %b)')} {plan.meal_slot} has been skipped at no charge."

    elif req.request_type == ChangeRequestType.RESCHEDULE.value and req.end_date:
        source_d = (
            db.query(Delivery).filter(Delivery.id == req.delivery_id).first()
            if req.delivery_id
            else get_or_create_delivery_for_date(db, subscription=sub, plan=plan, target_date=req.target_date)
        )
        moved_qty = source_d.planned_quantity or req.requested_quantity or sub.default_quantity
        source_d.planned_quantity = 0
        source_d.billable_quantity = 0
        source_d.status = DeliveryStatus.RESCHEDULED.value
        source_d.rescheduled_to_date = req.end_date
        source_d.notes = f"Rescheduled to {req.end_date.isoformat()}"

        dest_d = get_or_create_delivery_for_date(db, subscription=sub, plan=plan, target_date=req.end_date)
        dest_d.planned_quantity = moved_qty
        dest_d.billable_quantity = moved_qty
        dest_d.status = DeliveryStatus.SCHEDULED.value
        dest_d.rescheduled_from_date = req.target_date
        dest_d.notes = f"Rescheduled from {req.target_date.isoformat()}"
        req.delivery_id = source_d.id
        db.flush()
        sync_customer_invoices_for_date(
            db, merchant_id=req.merchant_id, customer_id=req.customer_id, target_date=req.target_date
        )
        sync_customer_invoices_for_date(
            db, merchant_id=req.merchant_id, customer_id=req.customer_id, target_date=req.end_date
        )
        notify_text = (
            f"Approved! Your {req.target_date.strftime('%A (%d %b)')} {plan.meal_slot} has been shifted to "
            f"{req.end_date.strftime('%A (%d %b)')}."
        )

    elif req.request_type == ChangeRequestType.PAUSE.value:
        sub.status = SubscriptionStatus.PAUSED.value
        sub.paused_from = req.target_date
        sub.paused_until = req.end_date
        deliveries_q = db.query(Delivery).filter(
            Delivery.subscription_id == sub.id,
            Delivery.delivery_date >= req.target_date,
        )
        if req.end_date:
            deliveries_q = deliveries_q.filter(Delivery.delivery_date <= req.end_date)
        for d in deliveries_q.all():
            if d.status in (DeliveryStatus.SCHEDULED.value, DeliveryStatus.ACCEPTED.value):
                d.planned_quantity = 0
                d.billable_quantity = 0
                d.status = DeliveryStatus.SKIPPED.value
        db.flush()
        sync_customer_invoices_for_date(
            db, merchant_id=req.merchant_id, customer_id=req.customer_id, target_date=req.target_date
        )
        until_txt = f" until {req.end_date.isoformat()}" if req.end_date else ""
        notify_text = f"Approved! Your subscription is paused from {req.target_date.isoformat()}{until_txt}."

    elif req.request_type == ChangeRequestType.RESUME.value:
        sub.status = SubscriptionStatus.ACTIVE.value
        sub.paused_from = None
        sub.paused_until = None
        generate_deliveries_for_subscription(db, subscription=sub, plan=plan, start_from=req.target_date)
        notify_text = f"Welcome back! Your {plan.name} subscription resumes on {req.target_date.isoformat()}."

    else:
        notify_text = f"Merchant reviewed your request for {req.target_date.isoformat()}: {req.merchant_note}"

    record_audit(
        db,
        merchant_id=req.merchant_id,
        actor_type="MERCHANT",
        actor_id="merchant",
        action="ORDER_CHANGE_APPROVED",
        entity_type="order_change_request",
        entity_id=req.id,
        summary=f"Approved {req.request_type} for {customer.name} on {req.target_date.isoformat()} -> qty {req.requested_quantity}.",
        details={"delivery_id": req.delivery_id, "merchant_note": req.merchant_note},
    )

    await send_whatsapp_outbound(
        db,
        merchant_id=req.merchant_id,
        customer_phone=customer.phone,
        customer_id=customer.id,
        text=notify_text,
    )
    return req


async def reschedule_plan_date(
    db: Session,
    *,
    plan: SubscriptionPlan,
    from_date: date,
    to_date: date,
    reason: str = "",
    notify_customers: bool = True,
) -> dict:
    """Shift all active scheduled occurrences for a plan from one date to another and notify subscribers."""
    if from_date == to_date:
        raise ValueError("Source date and target date must be different.")

    merchant = db.query(Merchant).filter(Merchant.id == plan.merchant_id).one()
    active_subs = (
        db.query(Subscription)
        .filter(
            Subscription.merchant_id == plan.merchant_id,
            Subscription.plan_id == plan.id,
            Subscription.status == SubscriptionStatus.ACTIVE.value,
        )
        .all()
    )

    shifted_count = 0
    notified_customers = 0
    note_suffix = f" ({reason.strip()})" if reason.strip() else ""

    for sub in active_subs:
        src = (
            db.query(Delivery)
            .filter(
                Delivery.subscription_id == sub.id,
                Delivery.delivery_date == from_date,
                Delivery.meal_slot == plan.meal_slot,
            )
            .first()
        )
        if src and src.status in (DeliveryStatus.SKIPPED.value, DeliveryStatus.CANCELLED.value, DeliveryStatus.RESCHEDULED.value):
            continue
        if not src:
            src = Delivery(
                merchant_id=sub.merchant_id,
                customer_id=sub.customer_id,
                subscription_id=sub.id,
                delivery_date=from_date,
                meal_slot=plan.meal_slot,
                planned_quantity=sub.default_quantity,
                unit_price_paise=plan.price_paise,
                billable_quantity=sub.default_quantity,
                status=DeliveryStatus.SCHEDULED.value,
            )
            db.add(src)
            db.flush()

        moved_qty = src.planned_quantity or sub.default_quantity
        src.planned_quantity = 0
        src.billable_quantity = 0
        src.status = DeliveryStatus.RESCHEDULED.value
        src.rescheduled_to_date = to_date
        src.notes = f"Shifted to {to_date.strftime('%a %d %b')}{note_suffix}"

        dest = get_or_create_delivery_for_date(db, subscription=sub, plan=plan, target_date=to_date)
        dest.planned_quantity = moved_qty
        dest.billable_quantity = moved_qty
        dest.status = DeliveryStatus.SCHEDULED.value
        dest.rescheduled_from_date = from_date
        dest.notes = f"Shifted from {from_date.strftime('%a %d %b')}{note_suffix}"
        db.flush()

        sync_customer_invoices_for_date(
            db, merchant_id=plan.merchant_id, customer_id=sub.customer_id, target_date=from_date
        )
        sync_customer_invoices_for_date(
            db, merchant_id=plan.merchant_id, customer_id=sub.customer_id, target_date=to_date
        )
        shifted_count += 1

        if notify_customers:
            cust = db.query(Customer).filter(Customer.id == sub.customer_id).first()
            if cust:
                reason_line = f"\nReason: {reason.strip()}" if reason.strip() else ""
                await send_whatsapp_outbound(
                    db,
                    merchant_id=merchant.id,
                    customer_phone=cust.phone,
                    customer_id=cust.id,
                    text=(
                        f"Schedule update from {merchant.business_name}: {plan.name} on "
                        f"{from_date.strftime('%A, %d %b')} has been shifted to {to_date.strftime('%A, %d %b')} "
                        f"at {plan.delivery_time}.{reason_line}\n"
                        "Reply 'Skip' if you cannot make the new date."
                    ),
                )
                notified_customers += 1

    record_audit(
        db,
        merchant_id=plan.merchant_id,
        actor_type="MERCHANT",
        actor_id=plan.merchant_id,
        action="PLAN_SCHEDULE_SHIFTED",
        entity_type="subscription_plan",
        entity_id=plan.id,
        summary=(
            f"Shifted {plan.name} from {from_date.isoformat()} to {to_date.isoformat()} "
            f"for {shifted_count} subscribers{note_suffix}."
        ),
        details={
            "plan_id": plan.id,
            "from_date": from_date.isoformat(),
            "to_date": to_date.isoformat(),
            "shifted_count": shifted_count,
            "notified_customers": notified_customers,
        },
    )

    return {
        "ok": True,
        "plan_id": plan.id,
        "plan_name": plan.name,
        "from_date": from_date,
        "to_date": to_date,
        "shifted_count": shifted_count,
        "notified_customers": notified_customers,
        "message": (
            f"Shifted {shifted_count} scheduled entries from {from_date.strftime('%a %d %b')} "
            f"to {to_date.strftime('%a %d %b')}."
        ),
    }
