from datetime import date
import uuid

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.core.timezone import format_inr, now_ist, today_ist
from app.models.db_models import Customer, Delivery, Dispute, Invoice, InvoiceItem, Payment
from app.models.enums import DeliveryStatus, DisputeStatus, InvoiceItemType, InvoiceStatus, PaymentStatus
from app.services.audit import record_audit


def _gen_invoice_number(prefix: str) -> str:
    return f"INV-{prefix}-{uuid.uuid4().hex[:6].upper()}"


def recalculate_invoice(db: Session, invoice: Invoice) -> Invoice:
    """Deterministically recompute invoice totals from deliveries, holds, advances, credits, and verified payments."""
    customer = db.query(Customer).filter(Customer.id == invoice.customer_id).one()

    # Clear and rebuild delivery/hold items from authoritative Delivery & Dispute tables
    db.query(InvoiceItem).filter(
        InvoiceItem.invoice_id == invoice.id,
        InvoiceItem.item_type.in_([InvoiceItemType.DELIVERY.value, InvoiceItemType.DISPUTE_HOLD.value]),
    ).delete(synchronize_session=False)
    db.flush()

    q = db.query(Delivery).filter(
        Delivery.merchant_id == invoice.merchant_id,
        Delivery.customer_id == invoice.customer_id,
    )
    if invoice.scope == "DAILY":
        target_day = date.fromisoformat(invoice.billing_period)
        q = q.filter(Delivery.delivery_date == target_day)
    else:
        year, month = map(int, invoice.billing_period.split("-"))
        start = date(year, month, 1)
        end = date(year + 1, 1, 1) if month == 12 else date(year, month + 1, 1)
        q = q.filter(Delivery.delivery_date >= start, Delivery.delivery_date < end)

    deliveries = q.order_by(Delivery.delivery_date.asc()).all()

    subtotal_paise = 0
    disputed_hold_paise = 0

    for d in deliveries:
        if d.status in (
            DeliveryStatus.SKIPPED.value,
            DeliveryStatus.CANCELLED.value,
            DeliveryStatus.RESCHEDULED.value,
        ):
            continue

        open_dispute = (
            db.query(Dispute)
            .filter(
                Dispute.delivery_id == d.id,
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

        qty = d.billable_quantity
        line_amount = qty * d.unit_price_paise
        subtotal_paise += line_amount

        is_hold = open_dispute is not None
        if open_dispute is not None:
            disputed_hold_paise += open_dispute.disputed_amount_paise

        item = InvoiceItem(
            invoice_id=invoice.id,
            delivery_id=d.id,
            item_type=InvoiceItemType.DISPUTE_HOLD.value if is_hold else InvoiceItemType.DELIVERY.value,
            description=f"{d.delivery_date.isoformat()} {d.meal_slot.title()} ({qty} x {format_inr(d.unit_price_paise)})",
            quantity=qty,
            unit_price_paise=d.unit_price_paise,
            amount_paise=line_amount,
            is_on_hold=is_hold,
        )
        db.add(item)

    # Credits on this invoice
    credit_items = (
        db.query(InvoiceItem)
        .filter(
            InvoiceItem.invoice_id == invoice.id,
            InvoiceItem.item_type == InvoiceItemType.CREDIT.value,
        )
        .all()
    )
    credit_paise = sum(abs(ci.amount_paise) for ci in credit_items)

    # Advance applied: only apply verified advance balance on MONTHLY invoices (never double-apply on daily sub-invoices)
    advance_applied = 0
    if invoice.scope == "MONTHLY" and customer.advance_balance_paise > 0:
        net_before_adv = max(0, subtotal_paise - credit_paise - disputed_hold_paise)
        advance_applied = min(customer.advance_balance_paise, net_before_adv)

    total_payable = max(0, subtotal_paise - credit_paise - disputed_hold_paise - advance_applied)

    # Verified payments:
    # For DAILY invoice -> payments directly linked to this daily invoice.
    # For MONTHLY invoice -> payments linked to this monthly invoice PLUS payments linked to DAILY invoices in the same month (counted once!).
    if invoice.scope == "DAILY":
        paid_paise = (
            db.query(func.coalesce(func.sum(Payment.amount_paise), 0))
            .filter(
                Payment.invoice_id == invoice.id,
                Payment.status == PaymentStatus.SUCCESS.value,
            )
            .scalar()
        )
    else:
        month_prefix = invoice.billing_period  # YYYY-MM
        month_invoice_ids = [
            inv_id
            for (inv_id,) in db.query(Invoice.id)
            .filter(
                Invoice.merchant_id == invoice.merchant_id,
                Invoice.customer_id == invoice.customer_id,
                Invoice.billing_period.like(f"{month_prefix}%"),
            )
            .all()
        ]
        if month_invoice_ids:
            paid_paise = (
                db.query(func.coalesce(func.sum(Payment.amount_paise), 0))
                .filter(
                    Payment.invoice_id.in_(month_invoice_ids),
                    Payment.status == PaymentStatus.SUCCESS.value,
                )
                .scalar()
            )
        else:
            paid_paise = 0

    paid_paise = int(paid_paise or 0)
    outstanding_paise = max(0, total_payable - paid_paise)

    if disputed_hold_paise > 0 and outstanding_paise > 0:
        status = InvoiceStatus.ON_HOLD.value
    elif total_payable > 0 and outstanding_paise == 0:
        status = InvoiceStatus.PAID.value
    elif paid_paise > 0 and outstanding_paise > 0:
        status = InvoiceStatus.PARTIALLY_PAID.value
    else:
        status = InvoiceStatus.ISSUED.value

    invoice.subtotal_paise = subtotal_paise
    invoice.credit_paise = credit_paise
    invoice.advance_applied_paise = advance_applied
    invoice.disputed_hold_paise = disputed_hold_paise
    invoice.total_payable_paise = total_payable
    invoice.paid_paise = paid_paise
    invoice.outstanding_paise = outstanding_paise
    invoice.status = status
    invoice.updated_at = now_ist()
    db.flush()
    return invoice


def get_or_create_monthly_invoice(
    db: Session,
    *,
    merchant_id: str,
    customer_id: str,
    billing_period: str | None = None,
) -> Invoice:
    period = billing_period or today_ist().strftime("%Y-%m")
    inv = (
        db.query(Invoice)
        .filter(
            Invoice.merchant_id == merchant_id,
            Invoice.customer_id == customer_id,
            Invoice.billing_period == period,
            Invoice.scope == "MONTHLY",
        )
        .first()
    )
    if not inv:
        inv = Invoice(
            invoice_number=_gen_invoice_number(period.replace("-", "")),
            merchant_id=merchant_id,
            customer_id=customer_id,
            billing_period=period,
            scope="MONTHLY",
        )
        db.add(inv)
        db.flush()
    return recalculate_invoice(db, inv)


def get_or_create_daily_invoice(
    db: Session,
    *,
    merchant_id: str,
    customer_id: str,
    target_date: date,
) -> Invoice:
    period = target_date.isoformat()
    inv = (
        db.query(Invoice)
        .filter(
            Invoice.merchant_id == merchant_id,
            Invoice.customer_id == customer_id,
            Invoice.billing_period == period,
            Invoice.scope == "DAILY",
        )
        .first()
    )
    if not inv:
        inv = Invoice(
            invoice_number=_gen_invoice_number(period.replace("-", "")),
            merchant_id=merchant_id,
            customer_id=customer_id,
            billing_period=period,
            scope="DAILY",
        )
        db.add(inv)
        db.flush()
    return recalculate_invoice(db, inv)


def sync_customer_invoices_for_date(
    db: Session,
    *,
    merchant_id: str,
    customer_id: str,
    target_date: date,
) -> tuple[Invoice | None, Invoice]:
    """Recalculate any existing daily invoice for target_date and the month's monthly invoice."""
    daily_inv = (
        db.query(Invoice)
        .filter(
            Invoice.merchant_id == merchant_id,
            Invoice.customer_id == customer_id,
            Invoice.billing_period == target_date.isoformat(),
            Invoice.scope == "DAILY",
        )
        .first()
    )
    if daily_inv:
        recalculate_invoice(db, daily_inv)
    monthly_inv = get_or_create_monthly_invoice(
        db,
        merchant_id=merchant_id,
        customer_id=customer_id,
        billing_period=target_date.strftime("%Y-%m"),
    )
    return daily_inv, monthly_inv


def add_invoice_credit(
    db: Session,
    *,
    invoice: Invoice,
    amount_paise: int,
    description: str,
    actor_id: str = "merchant",
) -> Invoice:
    item = InvoiceItem(
        invoice_id=invoice.id,
        item_type=InvoiceItemType.CREDIT.value,
        description=description,
        quantity=1,
        unit_price_paise=amount_paise,
        amount_paise=-abs(amount_paise),
        is_on_hold=False,
    )
    db.add(item)
    db.flush()
    record_audit(
        db,
        merchant_id=invoice.merchant_id,
        actor_type="MERCHANT",
        actor_id=actor_id,
        action="INVOICE_CREDIT_ISSUED",
        entity_type="invoice",
        entity_id=invoice.id,
        summary=f"Issued credit of {format_inr(amount_paise)} on {invoice.invoice_number}: {description}",
        details={"amount_paise": amount_paise},
    )
    return recalculate_invoice(db, invoice)


def get_customer_outstanding_summary(db: Session, *, merchant_id: str, customer_id: str) -> dict:
    monthly_inv = get_or_create_monthly_invoice(db, merchant_id=merchant_id, customer_id=customer_id)
    customer = db.query(Customer).filter(Customer.id == customer_id).one()
    return {
        "invoice_id": monthly_inv.id,
        "invoice_number": monthly_inv.invoice_number,
        "billing_period": monthly_inv.billing_period,
        "subtotal_paise": monthly_inv.subtotal_paise,
        "advance_applied_paise": monthly_inv.advance_applied_paise,
        "advance_balance_paise": customer.advance_balance_paise,
        "credit_paise": monthly_inv.credit_paise,
        "disputed_hold_paise": monthly_inv.disputed_hold_paise,
        "total_payable_paise": monthly_inv.total_payable_paise,
        "paid_paise": monthly_inv.paid_paise,
        "outstanding_paise": monthly_inv.outstanding_paise,
        "status": monthly_inv.status,
    }
