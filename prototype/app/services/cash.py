import uuid

from sqlalchemy.orm import Session

from app.core.timezone import format_inr, now_ist
from app.models.db_models import CashCollection, Customer, Invoice, Payment
from app.models.enums import CashCollectionStatus, PaymentMode, PaymentStatus
from app.services.audit import record_audit
from app.services.billing import get_or_create_monthly_invoice, recalculate_invoice
from app.services.whatsapp_client import send_whatsapp_outbound


def create_pending_cash_collection(
    db: Session,
    *,
    merchant_id: str,
    customer_id: str,
    expected_amount_paise: int,
    invoice_id: str | None = None,
    collector_name: str = "Ramesh Rider",
    notes: str = "",
) -> CashCollection:
    if not invoice_id:
        inv = get_or_create_monthly_invoice(db, merchant_id=merchant_id, customer_id=customer_id)
        invoice_id = inv.id

    cc = CashCollection(
        merchant_id=merchant_id,
        customer_id=customer_id,
        invoice_id=invoice_id,
        collector_name=collector_name,
        expected_amount_paise=expected_amount_paise,
        collected_amount_paise=0,
        status=CashCollectionStatus.PENDING.value,
        notes=notes,
    )
    db.add(cc)
    db.flush()

    record_audit(
        db,
        merchant_id=merchant_id,
        actor_type="SYSTEM",
        actor_id="cash_service",
        action="CASH_COLLECTION_REQUESTED",
        entity_type="cash_collection",
        entity_id=cc.id,
        summary=f"Created pending cash collection of {format_inr(expected_amount_paise)} assigned to {collector_name}.",
        details={"customer_id": customer_id, "invoice_id": invoice_id},
    )
    return cc


async def record_cash_collected(
    db: Session,
    *,
    cash_collection: CashCollection,
    collected_amount_paise: int,
    collector_name: str,
    notes: str = "",
) -> CashCollection:
    if cash_collection.status in (CashCollectionStatus.COLLECTED_BY_RIDER.value, CashCollectionStatus.RECONCILED.value):
        return cash_collection

    inv = None
    if cash_collection.invoice_id:
        inv = db.query(Invoice).filter(Invoice.id == cash_collection.invoice_id).first()
    if not inv:
        inv = get_or_create_monthly_invoice(
            db,
            merchant_id=cash_collection.merchant_id,
            customer_id=cash_collection.customer_id,
        )
        cash_collection.invoice_id = inv.id

    txn_id = f"CASH-{uuid.uuid4().hex[:8].upper()}"
    payment = Payment(
        merchant_id=cash_collection.merchant_id,
        customer_id=cash_collection.customer_id,
        invoice_id=inv.id,
        payment_reference=f"CASH-REF-{cash_collection.id[:8].upper()}",
        provider="cash",
        provider_transaction_id=txn_id,
        payment_channel="CASH",
        mode=PaymentMode.CASH.value,
        amount_paise=collected_amount_paise,
        status=PaymentStatus.SUCCESS.value,
        is_digital_paytm_volume=False,  # Cash must NEVER count as Paytm digital volume
        verified_at=now_ist(),
        raw_payload={"collector_name": collector_name, "notes": notes},
    )
    db.add(payment)
    db.flush()

    cash_collection.collector_name = collector_name
    cash_collection.collected_amount_paise = collected_amount_paise
    cash_collection.status = CashCollectionStatus.COLLECTED_BY_RIDER.value
    cash_collection.payment_id = payment.id
    cash_collection.collected_at = now_ist()
    if notes:
        cash_collection.notes = notes
    db.flush()

    recalculate_invoice(db, inv)
    customer = db.query(Customer).filter(Customer.id == cash_collection.customer_id).one()

    record_audit(
        db,
        merchant_id=cash_collection.merchant_id,
        actor_type="RIDER",
        actor_id=collector_name,
        action="CASH_COLLECTED_FROM_CUSTOMER",
        entity_type="cash_collection",
        entity_id=cash_collection.id,
        summary=f"{collector_name} collected {format_inr(collected_amount_paise)} cash from {customer.name} (pending merchant handover).",
        details={"payment_id": payment.id, "invoice_id": inv.id},
    )

    await send_whatsapp_outbound(
        db,
        merchant_id=cash_collection.merchant_id,
        customer_phone=customer.phone,
        customer_id=customer.id,
        text=(
            f"Cash payment received! {collector_name} recorded {format_inr(collected_amount_paise)} "
            f"towards invoice {inv.invoice_number}. Updated balance: {format_inr(inv.outstanding_paise)}."
        ),
    )
    return cash_collection


def reconcile_cash_handover(
    db: Session,
    *,
    cash_collection: CashCollection,
    merchant_note: str = "Cash received from rider.",
) -> CashCollection:
    cash_collection.status = CashCollectionStatus.RECONCILED.value
    cash_collection.reconciled_at = now_ist()
    if merchant_note:
        cash_collection.notes = f"{cash_collection.notes or ''} | Reconciled: {merchant_note}".strip(" |")
    db.flush()

    record_audit(
        db,
        merchant_id=cash_collection.merchant_id,
        actor_type="MERCHANT",
        actor_id="merchant",
        action="CASH_HANDOVER_RECONCILED",
        entity_type="cash_collection",
        entity_id=cash_collection.id,
        summary=f"Merchant confirmed receiving {format_inr(cash_collection.collected_amount_paise)} from {cash_collection.collector_name}.",
        details={"note": merchant_note},
    )
    return cash_collection
