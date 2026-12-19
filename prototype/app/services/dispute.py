from sqlalchemy.orm import Session

from app.core.timezone import format_inr, now_ist
from app.models.db_models import Customer, Delivery, DeliveryEvidence, Dispute
from app.models.enums import DeliveryStatus, DisputeResolutionAction, DisputeStatus
from app.services.audit import record_audit
from app.services.billing import add_invoice_credit, get_or_create_daily_invoice, sync_customer_invoices_for_date
from app.services.payment import generate_payment_link_for_invoice
from app.services.whatsapp_client import send_whatsapp_outbound


async def open_delivery_dispute(
    db: Session,
    *,
    delivery: Delivery,
    customer_claimed_quantity: int,
    complaint: str,
) -> Dispute:
    customer = db.query(Customer).filter(Customer.id == delivery.customer_id).one()

    existing = (
        db.query(Dispute)
        .filter(
            Dispute.delivery_id == delivery.id,
            Dispute.status.in_(
                [
                    DisputeStatus.OPEN.value,
                    DisputeStatus.AWAITING_RIDER_INFO.value,
                    DisputeStatus.AWAITING_CUSTOMER_INFO.value,
                ]
            ),
        )
        .first()
    )
    if existing:
        return existing

    rider_qty = (
        delivery.rider_reported_quantity
        if delivery.rider_reported_quantity is not None
        else delivery.planned_quantity
    )
    ordered_qty = delivery.planned_quantity
    shortage = max(0, ordered_qty - customer_claimed_quantity)
    disputed_paise = shortage * delivery.unit_price_paise

    delivery.customer_confirmed_quantity = customer_claimed_quantity
    delivery.customer_confirmed_at = now_ist()
    delivery.status = DeliveryStatus.DISPUTED.value
    db.flush()

    daily_inv = get_or_create_daily_invoice(
        db,
        merchant_id=delivery.merchant_id,
        customer_id=delivery.customer_id,
        target_date=delivery.delivery_date,
    )

    ai_summary = (
        f"{customer.name} ordered {ordered_qty} {delivery.meal_slot}(es) on {delivery.delivery_date.isoformat()}. "
        f"Rider ({delivery.rider_name or 'Assigned Rider'}) reported {rider_qty} delivered, "
        f"but customer reports receiving {customer_claimed_quantity}. "
        f"Shortage: {shortage} meal(s) ({format_inr(disputed_paise)} held)."
    )
    suggested_action = (
        DisputeResolutionAction.BILL_ONLY_RECEIVED_QUANTITY.value
        if customer_claimed_quantity > 0
        else DisputeResolutionAction.REMOVE_DISPUTED_CHARGE.value
    )

    dispute = Dispute(
        merchant_id=delivery.merchant_id,
        customer_id=delivery.customer_id,
        delivery_id=delivery.id,
        invoice_id=daily_inv.id,
        ordered_quantity=ordered_qty,
        rider_claimed_quantity=rider_qty,
        customer_claimed_quantity=customer_claimed_quantity,
        disputed_amount_paise=disputed_paise,
        customer_complaint=complaint,
        ai_summary=ai_summary,
        ai_suggested_action=suggested_action,
        status=DisputeStatus.OPEN.value,
    )
    db.add(dispute)
    db.flush()

    ev = DeliveryEvidence(
        merchant_id=delivery.merchant_id,
        delivery_id=delivery.id,
        dispute_id=dispute.id,
        evidence_type="customer_dispute_report",
        source="customer",
        payload={
            "customer_claimed_quantity": customer_claimed_quantity,
            "complaint": complaint,
        },
    )
    db.add(ev)
    db.flush()

    # Hold disputed amount on daily + monthly invoices
    sync_customer_invoices_for_date(
        db,
        merchant_id=delivery.merchant_id,
        customer_id=delivery.customer_id,
        target_date=delivery.delivery_date,
    )

    record_audit(
        db,
        merchant_id=delivery.merchant_id,
        actor_type="CUSTOMER",
        actor_id=customer.id,
        action="DISPUTE_OPENED",
        entity_type="dispute",
        entity_id=dispute.id,
        summary=f"Dispute opened by {customer.name}: {ai_summary}",
        details={"delivery_id": delivery.id, "disputed_amount_paise": disputed_paise},
    )

    await send_whatsapp_outbound(
        db,
        merchant_id=delivery.merchant_id,
        customer_phone=customer.phone,
        customer_id=customer.id,
        text=(
            f"Sorry for the inconvenience, {customer.name}. We've opened a dispute ticket and placed "
            f"{format_inr(disputed_paise)} on hold while the merchant checks with the rider."
        ),
    )
    return dispute


def request_rider_details(
    db: Session,
    *,
    dispute: Dispute,
    rider_response: str,
    location_note: str,
    delivery_pin: str,
    photo_url: str,
) -> Dispute:
    dispute.rider_response = rider_response
    dispute.status = DisputeStatus.AWAITING_RIDER_INFO.value

    ev = DeliveryEvidence(
        merchant_id=dispute.merchant_id,
        delivery_id=dispute.delivery_id,
        dispute_id=dispute.id,
        evidence_type="rider_dispute_statement",
        source="rider",
        payload={
            "rider_response": rider_response,
            "location_note": location_note,
            "delivery_pin": delivery_pin,
            "photo_url": photo_url,
        },
        is_sample=True,
    )
    db.add(ev)
    db.flush()

    dispute.ai_summary = (
        f"{dispute.ai_summary} | Rider update: {rider_response} "
        f"(PIN {delivery_pin}, Location: {location_note})."
    )
    db.flush()

    record_audit(
        db,
        merchant_id=dispute.merchant_id,
        actor_type="MERCHANT",
        actor_id="merchant",
        action="DISPUTE_RIDER_DETAILS_RECORDED",
        entity_type="dispute",
        entity_id=dispute.id,
        summary=f"Recorded rider evidence for dispute {dispute.id[:8]}: {rider_response}",
        details={"location_note": location_note, "delivery_pin": delivery_pin},
    )
    return dispute


async def resolve_dispute(
    db: Session,
    *,
    dispute: Dispute,
    action: str,
    resolution_note: str = "",
    credit_paise: int = 0,
) -> dict:
    delivery = db.query(Delivery).filter(Delivery.id == dispute.delivery_id).one()
    customer = db.query(Customer).filter(Customer.id == dispute.customer_id).one()

    dispute.resolution_action = action
    dispute.resolution_note = resolution_note

    if action == DisputeResolutionAction.REQUEST_ADDITIONAL_INFO.value:
        dispute.status = DisputeStatus.AWAITING_CUSTOMER_INFO.value
        db.flush()
        await send_whatsapp_outbound(
            db,
            merchant_id=dispute.merchant_id,
            customer_phone=customer.phone,
            customer_id=customer.id,
            text=f"Merchant requested more details on your delivery dispute: {resolution_note or 'Could you share a photo of what arrived?'}",
        )
        return {"dispute": dispute, "payment_link": None}

    dispute.resolved_at = now_ist()

    if action == DisputeResolutionAction.BILL_ONLY_RECEIVED_QUANTITY.value:
        final_qty = max(0, dispute.customer_claimed_quantity)
        delivery.billable_quantity = final_qty
        delivery.status = DeliveryStatus.RESOLVED.value
        dispute.resolved_billable_quantity = final_qty
        dispute.status = DisputeStatus.RESOLVED.value
        customer_msg = (
            f"Dispute resolved! Merchant updated your {delivery.delivery_date.isoformat()} bill to "
            f"only {final_qty} lunch ({format_inr(final_qty * delivery.unit_price_paise)} instead of "
            f"{format_inr(dispute.ordered_quantity * delivery.unit_price_paise)})."
        )

    elif action == DisputeResolutionAction.REMOVE_DISPUTED_CHARGE.value:
        delivery.billable_quantity = 0
        delivery.status = DeliveryStatus.RESOLVED.value
        dispute.resolved_billable_quantity = 0
        dispute.status = DisputeStatus.RESOLVED.value
        customer_msg = (
            f"Dispute resolved! The disputed charge for {delivery.delivery_date.isoformat()} has been removed (₹0)."
        )

    elif action == DisputeResolutionAction.SEND_REPLACEMENT.value:
        delivery.billable_quantity = dispute.ordered_quantity
        delivery.status = DeliveryStatus.OUT_FOR_DELIVERY.value
        dispute.resolved_billable_quantity = dispute.ordered_quantity
        dispute.status = DisputeStatus.RESOLVED.value
        missing = max(1, dispute.ordered_quantity - dispute.customer_claimed_quantity)
        customer_msg = (
            f"Replacement on the way! The rider is sending the remaining {missing} meal(s) at no extra charge."
        )

    elif action == DisputeResolutionAction.ISSUE_CREDIT.value:
        amt = credit_paise or dispute.disputed_amount_paise
        delivery.status = DeliveryStatus.RESOLVED.value
        dispute.resolved_billable_quantity = delivery.billable_quantity
        dispute.status = DisputeStatus.RESOLVED.value
        daily_inv = get_or_create_daily_invoice(
            db,
            merchant_id=delivery.merchant_id,
            customer_id=delivery.customer_id,
            target_date=delivery.delivery_date,
        )
        add_invoice_credit(
            db,
            invoice=daily_inv,
            amount_paise=amt,
            description=f"Dispute credit ({delivery.delivery_date.isoformat()})",
        )
        customer_msg = f"Dispute resolved! A credit of {format_inr(amt)} has been applied to your bill."

    else:  # REJECT_CLAIM
        delivery.billable_quantity = dispute.ordered_quantity
        delivery.status = DeliveryStatus.RESOLVED.value
        dispute.resolved_billable_quantity = dispute.ordered_quantity
        dispute.status = DisputeStatus.REJECTED.value
        customer_msg = (
            f"Dispute reviewed: Delivery was confirmed with rider proof. "
            f"{resolution_note or 'Original charge stands.'}"
        )

    db.flush()

    daily_inv, monthly_inv = sync_customer_invoices_for_date(
        db,
        merchant_id=delivery.merchant_id,
        customer_id=delivery.customer_id,
        target_date=delivery.delivery_date,
    )
    target_inv = daily_inv or monthly_inv

    link_info = None
    if target_inv.outstanding_paise > 0 and action != DisputeResolutionAction.SEND_REPLACEMENT.value:
        link_info = generate_payment_link_for_invoice(db, invoice=target_inv, channel="PAYTM_UPI")
        if link_info.get("ok"):
            customer_msg += (
                f" Updated payable amount: {format_inr(target_inv.outstanding_paise)}. "
                f"Pay via Paytm link: {link_info['payment_link']}"
            )

    record_audit(
        db,
        merchant_id=dispute.merchant_id,
        actor_type="MERCHANT",
        actor_id="merchant",
        action="DISPUTE_RESOLVED",
        entity_type="dispute",
        entity_id=dispute.id,
        summary=(
            f"Resolved dispute {dispute.id[:8]} with {action}. "
            f"Invoice {target_inv.invoice_number} payable: {format_inr(target_inv.outstanding_paise)}."
        ),
        details={
            "action": action,
            "resolved_billable_quantity": dispute.resolved_billable_quantity,
            "invoice_id": target_inv.id,
            "outstanding_paise": target_inv.outstanding_paise,
        },
    )

    await send_whatsapp_outbound(
        db,
        merchant_id=dispute.merchant_id,
        customer_phone=customer.phone,
        customer_id=customer.id,
        text=customer_msg,
    )

    return {
        "dispute": dispute,
        "daily_invoice": daily_inv,
        "monthly_invoice": monthly_inv,
        "payment_link": link_info,
    }
