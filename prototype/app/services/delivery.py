from sqlalchemy.orm import Session

from app.core.timezone import format_inr, now_ist
from app.models.db_models import Customer, Delivery, DeliveryEvidence
from app.models.enums import DeliveryStatus
from app.services.audit import record_audit
from app.services.billing import get_or_create_daily_invoice, sync_customer_invoices_for_date
from app.services.dispute import open_delivery_dispute
from app.services.payment import generate_payment_link_for_invoice
from app.services.whatsapp_client import send_whatsapp_outbound

VALID_DELIVERY_STATUSES = {s.value for s in DeliveryStatus}


def update_delivery_status(
    db: Session,
    *,
    delivery: Delivery,
    status: str,
    rider_name: str | None = None,
    rider_reported_quantity: int | None = None,
    notes: str | None = None,
) -> Delivery:
    if status not in VALID_DELIVERY_STATUSES:
        raise ValueError(f"Unsupported delivery status: {status}")

    delivery.status = status
    if rider_name:
        delivery.rider_name = rider_name
    if rider_reported_quantity is not None:
        delivery.rider_reported_quantity = rider_reported_quantity
    if notes:
        delivery.notes = notes
    db.flush()

    record_audit(
        db,
        merchant_id=delivery.merchant_id,
        actor_type="MERCHANT",
        actor_id="merchant",
        action="DELIVERY_STATUS_UPDATED",
        entity_type="delivery",
        entity_id=delivery.id,
        summary=f"Delivery {delivery.delivery_date.isoformat()} moved to {status}.",
        details={"status": status, "planned_quantity": delivery.planned_quantity},
    )
    return delivery


async def rider_report_delivered(
    db: Session,
    *,
    delivery: Delivery,
    rider_name: str,
    delivered_quantity: int,
    delivery_pin: str,
    location_note: str,
    photo_url: str,
    notes: str,
) -> Delivery:
    delivery.status = DeliveryStatus.RIDER_REPORTED_DELIVERED.value
    delivery.rider_name = rider_name
    delivery.rider_reported_quantity = delivered_quantity
    delivery.rider_reported_at = now_ist()
    delivery.notes = notes
    db.flush()

    evidence_items = [
        DeliveryEvidence(
            merchant_id=delivery.merchant_id,
            delivery_id=delivery.id,
            evidence_type="timestamp_and_location",
            source="rider",
            payload={
                "reported_at": delivery.rider_reported_at.isoformat(),
                "location_note": location_note,
                "rider_name": rider_name,
                "reported_quantity": delivered_quantity,
            },
            is_sample=True,
        ),
        DeliveryEvidence(
            merchant_id=delivery.merchant_id,
            delivery_id=delivery.id,
            evidence_type="delivery_pin",
            source="rider",
            payload={"pin": delivery_pin},
            is_sample=True,
        ),
        DeliveryEvidence(
            merchant_id=delivery.merchant_id,
            delivery_id=delivery.id,
            evidence_type="delivery_photo",
            source="rider",
            payload={"photo_url": photo_url, "caption": notes},
            is_sample=True,
        ),
    ]
    for ev in evidence_items:
        db.add(ev)
    db.flush()

    # Ensure daily & monthly provisional invoices reflect planned/ordered quantity
    daily_inv = get_or_create_daily_invoice(
        db,
        merchant_id=delivery.merchant_id,
        customer_id=delivery.customer_id,
        target_date=delivery.delivery_date,
    )
    sync_customer_invoices_for_date(
        db,
        merchant_id=delivery.merchant_id,
        customer_id=delivery.customer_id,
        target_date=delivery.delivery_date,
    )

    customer = db.query(Customer).filter(Customer.id == delivery.customer_id).one()

    record_audit(
        db,
        merchant_id=delivery.merchant_id,
        actor_type="RIDER",
        actor_id=rider_name,
        action="RIDER_REPORTED_DELIVERED",
        entity_type="delivery",
        entity_id=delivery.id,
        summary=(
            f"Rider {rider_name} reported delivering {delivered_quantity} {delivery.meal_slot}(s) "
            f"to {customer.name} (provisional bill {format_inr(daily_inv.total_payable_paise)})."
        ),
        details={"delivered_quantity": delivered_quantity, "daily_invoice_id": daily_inv.id},
    )

    await send_whatsapp_outbound(
        db,
        merchant_id=delivery.merchant_id,
        customer_phone=customer.phone,
        customer_id=customer.id,
        text=(
            f"Your {delivery.meal_slot} ({delivered_quantity} box(es)) has been marked as delivered by {rider_name}. "
            "Did you receive your order?"
        ),
        buttons=[
            {"id": f"CONFIRM_RECEIVED:{delivery.id}", "title": "Received"},
            {"id": f"CONFIRM_NOT_RECEIVED:{delivery.id}", "title": "Not received"},
            {"id": f"CONFIRM_INCORRECT:{delivery.id}", "title": "Incorrect quantity"},
        ],
    )
    return delivery


async def handle_customer_delivery_confirmation(
    db: Session,
    *,
    delivery: Delivery,
    outcome: str,
    received_quantity: int | None = None,
    complaint: str | None = None,
) -> dict:
    customer = db.query(Customer).filter(Customer.id == delivery.customer_id).one()

    if outcome == "RECEIVED":
        qty = received_quantity if received_quantity is not None else delivery.planned_quantity
        delivery.customer_confirmed_quantity = qty
        delivery.customer_confirmed_at = now_ist()
        delivery.billable_quantity = qty
        delivery.status = DeliveryStatus.CUSTOMER_CONFIRMED.value
        db.flush()

        daily_inv = get_or_create_daily_invoice(
            db,
            merchant_id=delivery.merchant_id,
            customer_id=delivery.customer_id,
            target_date=delivery.delivery_date,
        )
        sync_customer_invoices_for_date(
            db,
            merchant_id=delivery.merchant_id,
            customer_id=delivery.customer_id,
            target_date=delivery.delivery_date,
        )
        link_info = generate_payment_link_for_invoice(db, invoice=daily_inv, channel="PAYTM_UPI")

        ev = DeliveryEvidence(
            merchant_id=delivery.merchant_id,
            delivery_id=delivery.id,
            evidence_type="customer_confirmation",
            source="customer",
            payload={"outcome": "RECEIVED", "received_quantity": qty},
        )
        db.add(ev)
        db.flush()

        record_audit(
            db,
            merchant_id=delivery.merchant_id,
            actor_type="CUSTOMER",
            actor_id=customer.id,
            action="CUSTOMER_CONFIRMED_DELIVERY",
            entity_type="delivery",
            entity_id=delivery.id,
            summary=f"{customer.name} confirmed receiving {qty} meal(s).",
            details={"invoice_id": daily_inv.id},
        )

        msg = (
            f"Thank you for confirming, {customer.name}! "
            f"Your bill for {delivery.delivery_date.isoformat()} is {format_inr(daily_inv.outstanding_paise)}."
        )
        if link_info.get("ok"):
            msg += f" Pay via Paytm: {link_info['payment_link']}"

        await send_whatsapp_outbound(
            db,
            merchant_id=delivery.merchant_id,
            customer_phone=customer.phone,
            customer_id=customer.id,
            text=msg,
        )
        return {"status": "CUSTOMER_CONFIRMED", "delivery_id": delivery.id, "invoice_id": daily_inv.id}

    # NOT_RECEIVED or INCORRECT_QUANTITY -> open dispute!
    reported_qty = 0 if outcome == "NOT_RECEIVED" else (received_quantity if received_quantity is not None else 1)
    complaint_text = complaint or (
        "Customer reported order was not received."
        if outcome == "NOT_RECEIVED"
        else f"Customer reported receiving only {reported_qty} out of {delivery.planned_quantity} lunches."
    )
    dispute = await open_delivery_dispute(
        db,
        delivery=delivery,
        customer_claimed_quantity=reported_qty,
        complaint=complaint_text,
    )
    return {"status": "DISPUTED", "delivery_id": delivery.id, "dispute_id": dispute.id}
