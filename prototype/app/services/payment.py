from abc import ABC, abstractmethod
from datetime import date
import hashlib
import hmac
import uuid

from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.timezone import format_inr, now_ist
from app.models.db_models import Customer, Invoice, Payment
from app.models.enums import PaymentMode, PaymentStatus
from app.services.audit import record_audit
from app.services.billing import recalculate_invoice, sync_customer_invoices_for_date
from app.services.whatsapp_client import send_whatsapp_outbound


class PaymentProvider(ABC):
    @abstractmethod
    def create_payment_link(self, invoice: Invoice, channel: str) -> tuple[str, str]:
        """Return (payment_reference, payment_link)."""

    @abstractmethod
    def verify_signature(self, payment_reference: str, transaction_id: str, amount_paise: int, signature: str | None) -> bool:
        """Verify provider webhook signature."""


class SimulatedPaytmProvider(PaymentProvider):
    def create_payment_link(self, invoice: Invoice, channel: str) -> tuple[str, str]:
        settings = get_settings()
        ref = f"PYTM-{invoice.invoice_number}-{uuid.uuid4().hex[:6].upper()}"
        base = settings.public_base_url.rstrip("/")
        link = (
            f"{base}/pay/simulated-paytm?ref={ref}"
            f"&inv={invoice.invoice_number}&amount_paise={invoice.outstanding_paise}&channel={channel}"
        )
        return ref, link

    def verify_signature(self, payment_reference: str, transaction_id: str, amount_paise: int, signature: str | None) -> bool:
        settings = get_settings()
        if not signature:
            # In prototype simulator mode, allow unsigned local simulation payloads unless signature is explicitly provided
            return settings.payment_provider == "simulated_paytm"
        payload = f"{payment_reference}|{transaction_id}|{amount_paise}".encode("utf-8")
        expected = hmac.new(settings.paytm_merchant_key.encode("utf-8"), payload, hashlib.sha256).hexdigest()
        return hmac.compare_digest(expected, signature)


def get_payment_provider() -> PaymentProvider:
    return SimulatedPaytmProvider()


def generate_payment_link_for_invoice(
    db: Session,
    *,
    invoice: Invoice,
    channel: str = "PAYTM_UPI",
) -> dict:
    invoice = recalculate_invoice(db, invoice)
    if invoice.outstanding_paise <= 0:
        return {
            "ok": False,
            "reason": "Invoice has zero outstanding balance.",
            "invoice_id": invoice.id,
            "invoice_number": invoice.invoice_number,
            "outstanding_paise": invoice.outstanding_paise,
        }

    provider = get_payment_provider()
    ref, link = provider.create_payment_link(invoice, channel)
    invoice.payment_reference = ref
    invoice.payment_link = link
    invoice.updated_at = now_ist()

    payment = Payment(
        merchant_id=invoice.merchant_id,
        customer_id=invoice.customer_id,
        invoice_id=invoice.id,
        payment_reference=ref,
        provider=get_settings().payment_provider,
        payment_channel=channel,
        mode=PaymentMode.PAYTM_ONLINE.value,
        amount_paise=invoice.outstanding_paise,
        status=PaymentStatus.PENDING.value,
        is_digital_paytm_volume=True,
        raw_payload={"generated_link": link},
    )
    db.add(payment)
    db.flush()

    record_audit(
        db,
        merchant_id=invoice.merchant_id,
        actor_type="SYSTEM",
        actor_id="paytm_gateway",
        action="PAYMENT_LINK_GENERATED",
        entity_type="invoice",
        entity_id=invoice.id,
        summary=f"Generated Paytm link {ref} for {invoice.invoice_number} ({format_inr(invoice.outstanding_paise)})",
        details={"payment_reference": ref, "amount_paise": invoice.outstanding_paise, "channel": channel},
    )

    return {
        "ok": True,
        "invoice_id": invoice.id,
        "invoice_number": invoice.invoice_number,
        "payment_reference": ref,
        "payment_link": link,
        "amount_paise": invoice.outstanding_paise,
        "channel": channel,
    }


async def process_paytm_webhook(
    db: Session,
    *,
    payment_reference: str,
    transaction_id: str,
    amount_paise: int,
    status: str,
    payment_channel: str = "GPAY_VIA_PAYTM",
    invoice_number: str | None = None,
    signature: str | None = None,
) -> dict:
    provider = get_payment_provider()
    if not provider.verify_signature(payment_reference, transaction_id, amount_paise, signature):
        return {"ok": False, "code": "INVALID_SIGNATURE", "message": "Invalid Paytm webhook signature."}

    # 1. Duplicate transaction ID check (idempotency)
    existing_txn = (
        db.query(Payment)
        .filter(Payment.provider_transaction_id == transaction_id)
        .first()
    )
    if existing_txn:
        record_audit(
            db,
            merchant_id=existing_txn.merchant_id,
            actor_type="PAYMENT_WEBHOOK",
            actor_id=transaction_id,
            action="DUPLICATE_PAYMENT_WEBHOOK_IGNORED",
            entity_type="payment",
            entity_id=existing_txn.id,
            summary=f"Ignored duplicate webhook for transaction {transaction_id}; no double credit applied.",
            details={"payment_reference": payment_reference, "transaction_id": transaction_id},
        )
        inv = db.query(Invoice).filter(Invoice.id == existing_txn.invoice_id).one()
        return {
            "ok": True,
            "duplicate": True,
            "message": "Duplicate webhook ignored; invoice already credited once.",
            "payment_id": existing_txn.id,
            "invoice_id": inv.id,
            "invoice_number": inv.invoice_number,
            "outstanding_paise": inv.outstanding_paise,
            "merchant_id": existing_txn.merchant_id,
        }

    # 2. Match invoice by payment_reference
    invoice = db.query(Invoice).filter(Invoice.payment_reference == payment_reference).first()
    if not invoice:
        return {
            "ok": False,
            "code": "REFERENCE_NOT_FOUND",
            "message": f"Unknown payment reference: {payment_reference}",
        }

    # 3. Verify explicit invoice_number if supplied
    if invoice_number and invoice_number != invoice.invoice_number:
        record_audit(
            db,
            merchant_id=invoice.merchant_id,
            actor_type="PAYMENT_WEBHOOK",
            actor_id=transaction_id,
            action="INCORRECT_INVOICE_REFERENCE",
            entity_type="invoice",
            entity_id=invoice.id,
            summary=f"Rejected payment {transaction_id}: invoice_number {invoice_number} does not match {invoice.invoice_number}",
            details={"expected": invoice.invoice_number, "provided": invoice_number},
        )
        return {
            "ok": False,
            "code": "INVOICE_MISMATCH",
            "message": f"Invoice reference mismatch: expected {invoice.invoice_number}, got {invoice_number}.",
        }

    # Find pending payment record or create a fresh one
    payment = (
        db.query(Payment)
        .filter(
            Payment.invoice_id == invoice.id,
            Payment.payment_reference == payment_reference,
            Payment.status == PaymentStatus.PENDING.value,
        )
        .order_by(Payment.created_at.desc())
        .first()
    )

    if status == PaymentStatus.FAILED.value:
        if payment:
            payment.status = PaymentStatus.FAILED.value
            payment.provider_transaction_id = transaction_id
            payment.payment_channel = payment_channel
            payment.raw_payload = {"status": status, "transaction_id": transaction_id, "amount_paise": amount_paise}
        else:
            payment = Payment(
                merchant_id=invoice.merchant_id,
                customer_id=invoice.customer_id,
                invoice_id=invoice.id,
                payment_reference=payment_reference,
                provider=get_settings().payment_provider,
                provider_transaction_id=transaction_id,
                payment_channel=payment_channel,
                mode=PaymentMode.PAYTM_ONLINE.value,
                amount_paise=amount_paise,
                status=PaymentStatus.FAILED.value,
                is_digital_paytm_volume=True,
                raw_payload={"status": status},
            )
            db.add(payment)
        db.flush()
        record_audit(
            db,
            merchant_id=invoice.merchant_id,
            actor_type="PAYMENT_WEBHOOK",
            actor_id=transaction_id,
            action="PAYMENT_FAILED",
            entity_type="payment",
            entity_id=payment.id,
            summary=f"Payment failed for {invoice.invoice_number} ({format_inr(amount_paise)})",
            details={"transaction_id": transaction_id},
        )
        return {
            "ok": True,
            "duplicate": False,
            "status": "FAILED",
            "payment_id": payment.id,
            "invoice_id": invoice.id,
            "outstanding_paise": invoice.outstanding_paise,
            "merchant_id": invoice.merchant_id,
        }

    if status == PaymentStatus.PENDING.value:
        return {
            "ok": True,
            "duplicate": False,
            "status": "PENDING",
            "invoice_id": invoice.id,
            "outstanding_paise": invoice.outstanding_paise,
            "merchant_id": invoice.merchant_id,
        }

    # Prevent paying an already settled invoice
    recalculate_invoice(db, invoice)
    if invoice.outstanding_paise <= 0:
        return {
            "ok": False,
            "code": "ALREADY_PAID",
            "message": f"Invoice {invoice.invoice_number} is already paid in full.",
        }

    if not payment:
        payment = Payment(
            merchant_id=invoice.merchant_id,
            customer_id=invoice.customer_id,
            invoice_id=invoice.id,
            payment_reference=payment_reference,
            provider=get_settings().payment_provider,
            payment_channel=payment_channel,
            mode=PaymentMode.PAYTM_ONLINE.value,
            amount_paise=amount_paise,
            is_digital_paytm_volume=True,
        )
        db.add(payment)

    payment.provider_transaction_id = transaction_id
    payment.payment_channel = payment_channel
    payment.amount_paise = amount_paise
    payment.status = PaymentStatus.SUCCESS.value
    payment.is_digital_paytm_volume = True
    payment.verified_at = now_ist()
    payment.raw_payload = {
        "payment_reference": payment_reference,
        "transaction_id": transaction_id,
        "amount_paise": amount_paise,
        "status": status,
        "payment_channel": payment_channel,
    }
    db.flush()

    # Recalculate daily + monthly invoice deterministically
    if invoice.scope == "DAILY":
        target_d = date.fromisoformat(invoice.billing_period)
        daily_inv, monthly_inv = sync_customer_invoices_for_date(
            db,
            merchant_id=invoice.merchant_id,
            customer_id=invoice.customer_id,
            target_date=target_d,
        )
        final_inv = daily_inv or invoice
    else:
        final_inv = recalculate_invoice(db, invoice)
        monthly_inv = final_inv

    customer = db.query(Customer).filter(Customer.id == invoice.customer_id).one()

    record_audit(
        db,
        merchant_id=invoice.merchant_id,
        actor_type="PAYMENT_WEBHOOK",
        actor_id=transaction_id,
        action="PAYMENT_VERIFIED",
        entity_type="payment",
        entity_id=payment.id,
        summary=(
            f"Verified {payment_channel} payment of {format_inr(amount_paise)} for {customer.name} "
            f"({final_inv.invoice_number}). Outstanding: {format_inr(final_inv.outstanding_paise)}"
        ),
        details={
            "invoice_id": final_inv.id,
            "monthly_invoice_id": monthly_inv.id,
            "transaction_id": transaction_id,
            "amount_paise": amount_paise,
        },
    )

    await send_whatsapp_outbound(
        db,
        merchant_id=invoice.merchant_id,
        customer_phone=customer.phone,
        customer_id=customer.id,
        text=(
            f"Payment verified! Thank you, {customer.name}. "
            f"Received {format_inr(amount_paise)} via {payment_channel.replace('_', ' ')} "
            f"(Ref: {transaction_id}). Invoice {final_inv.invoice_number} balance is now "
            f"{format_inr(final_inv.outstanding_paise)}."
        ),
    )

    return {
        "ok": True,
        "duplicate": False,
        "status": "SUCCESS",
        "payment_id": payment.id,
        "merchant_id": invoice.merchant_id,
        "customer_id": customer.id,
        "invoice_id": final_inv.id,
        "invoice_number": final_inv.invoice_number,
        "invoice_outstanding_paise": final_inv.outstanding_paise,
        "monthly_invoice_id": monthly_inv.id,
        "monthly_paid_paise": monthly_inv.paid_paise,
        "monthly_outstanding_paise": monthly_inv.outstanding_paise,
    }
