from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.api.dashboard import _get_merchant_or_404
from app.core.database import get_db
from app.core.ws import ws_manager
from app.models.db_models import CashCollection, Customer, Invoice, Payment
from app.schemas.payment import (
    CashCollectionCreate,
    CashCollectionOut,
    CashReconcileRequest,
    CashRecordRequest,
    GeneratePaymentLinkRequest,
    InvoiceItemOut,
    InvoiceOut,
    PaymentOut,
    PaymentSimulateWebhookRequest,
)
from app.services.billing import recalculate_invoice
from app.services.cash import (
    create_pending_cash_collection,
    reconcile_cash_handover,
    record_cash_collected,
)
from app.services.payment import generate_payment_link_for_invoice, process_paytm_webhook

router = APIRouter(tags=["Billing, Paytm & Cash"])


def _invoice_to_out(inv: Invoice, cust: Customer | None) -> InvoiceOut:
    return InvoiceOut(
        id=inv.id,
        invoice_number=inv.invoice_number,
        merchant_id=inv.merchant_id,
        customer_id=inv.customer_id,
        customer_name=cust.name if cust else "",
        billing_period=inv.billing_period,
        scope=inv.scope,
        subtotal_paise=inv.subtotal_paise,
        credit_paise=inv.credit_paise,
        advance_applied_paise=inv.advance_applied_paise,
        disputed_hold_paise=inv.disputed_hold_paise,
        total_payable_paise=inv.total_payable_paise,
        paid_paise=inv.paid_paise,
        outstanding_paise=inv.outstanding_paise,
        status=inv.status,
        payment_reference=inv.payment_reference,
        payment_link=inv.payment_link,
        items=[InvoiceItemOut.model_validate(it) for it in inv.items],
        created_at=inv.created_at,
        updated_at=inv.updated_at,
    )


@router.get("/api/v1/merchants/{merchant_id}/invoices", response_model=list[InvoiceOut])
def list_invoices(
    merchant_id: str,
    customer_id: str | None = None,
    scope: str | None = None,
    db: Session = Depends(get_db),
) -> list[InvoiceOut]:
    m = _get_merchant_or_404(db, merchant_id)
    q = db.query(Invoice).filter(Invoice.merchant_id == m.id)
    if customer_id:
        q = q.filter(Invoice.customer_id == customer_id)
    if scope:
        q = q.filter(Invoice.scope == scope)
    rows = q.order_by(Invoice.updated_at.desc()).all()
    cust_map = {c.id: c for c in db.query(Customer).filter(Customer.merchant_id == m.id).all()}
    return [_invoice_to_out(inv, cust_map.get(inv.customer_id)) for inv in rows]


@router.get("/api/v1/invoices/{invoice_id}", response_model=InvoiceOut)
def get_invoice(invoice_id: str, db: Session = Depends(get_db)) -> InvoiceOut:
    inv = db.query(Invoice).filter(Invoice.id == invoice_id).first()
    if not inv:
        raise HTTPException(status_code=404, detail="Invoice not found")
    recalculate_invoice(db, inv)
    db.commit()
    cust = db.query(Customer).filter(Customer.id == inv.customer_id).first()
    return _invoice_to_out(inv, cust)


@router.post("/api/v1/invoices/{invoice_id}/payment-link")
async def create_invoice_payment_link(
    invoice_id: str,
    payload: GeneratePaymentLinkRequest | None = None,
    db: Session = Depends(get_db),
) -> dict:
    inv = db.query(Invoice).filter(Invoice.id == invoice_id).first()
    if not inv:
        raise HTTPException(status_code=404, detail="Invoice not found")
    channel = payload.channel if payload else "PAYTM_UPI"
    res = generate_payment_link_for_invoice(db, invoice=inv, channel=channel)
    db.commit()
    if res.get("ok"):
        await ws_manager.broadcast("payment_link_generated", inv.merchant_id, res)
    return res


@router.get("/api/v1/merchants/{merchant_id}/payments", response_model=list[PaymentOut])
def list_payments(merchant_id: str, db: Session = Depends(get_db)) -> list[PaymentOut]:
    m = _get_merchant_or_404(db, merchant_id)
    rows = db.query(Payment).filter(Payment.merchant_id == m.id).order_by(Payment.created_at.desc()).all()
    cust_map = {c.id: c for c in db.query(Customer).filter(Customer.merchant_id == m.id).all()}
    return [
        PaymentOut(
            id=p.id,
            merchant_id=p.merchant_id,
            customer_id=p.customer_id,
            customer_name=cust_map[p.customer_id].name if p.customer_id in cust_map else "",
            invoice_id=p.invoice_id,
            payment_reference=p.payment_reference,
            provider=p.provider,
            provider_transaction_id=p.provider_transaction_id,
            payment_channel=p.payment_channel,
            mode=p.mode,
            amount_paise=p.amount_paise,
            status=p.status,
            is_digital_paytm_volume=p.is_digital_paytm_volume,
            created_at=p.created_at,
            verified_at=p.verified_at,
        )
        for p in rows
    ]


@router.post("/api/v1/payments/paytm/webhook")
async def paytm_payment_webhook(
    payload: PaymentSimulateWebhookRequest,
    db: Session = Depends(get_db),
) -> dict:
    res = await process_paytm_webhook(
        db,
        payment_reference=payload.payment_reference,
        invoice_number=payload.invoice_number,
        transaction_id=payload.transaction_id,
        amount_paise=payload.amount_paise,
        status=payload.status,
        payment_channel=payload.payment_channel,
        signature=payload.signature,
    )
    if not res.get("ok"):
        db.commit()
        raise HTTPException(status_code=400, detail=res)
    db.commit()

    if res.get("merchant_id") and not res.get("duplicate"):
        await ws_manager.broadcast("payment_verified", res["merchant_id"], res)
    return res


@router.get("/pay/simulated-paytm")
def simulated_paytm_checkout_info(ref: str, inv: str, amount_paise: int, channel: str = "PAYTM_UPI") -> dict:
    """Simulated Paytm checkout endpoint for clickable payment links in demos."""
    return {
        "provider": "simulated_paytm",
        "payment_reference": ref,
        "invoice_number": inv,
        "amount_paise": amount_paise,
        "amount_inr": amount_paise / 100,
        "channel": channel,
        "supported_apps": ["Paytm UPI", "Google Pay (via Paytm Link)", "PhonePe"],
        "instructions": "POST to /api/v1/payments/paytm/webhook with this payment_reference to simulate payment verification.",
    }


@router.get("/api/v1/merchants/{merchant_id}/cash-collections", response_model=list[CashCollectionOut])
def list_cash_collections(merchant_id: str, db: Session = Depends(get_db)) -> list[CashCollectionOut]:
    m = _get_merchant_or_404(db, merchant_id)
    rows = db.query(CashCollection).filter(CashCollection.merchant_id == m.id).order_by(CashCollection.created_at.desc()).all()
    cust_map = {c.id: c for c in db.query(Customer).filter(Customer.merchant_id == m.id).all()}
    return [
        CashCollectionOut(
            id=cc.id,
            merchant_id=cc.merchant_id,
            customer_id=cc.customer_id,
            customer_name=cust_map[cc.customer_id].name if cc.customer_id in cust_map else "",
            invoice_id=cc.invoice_id,
            collector_name=cc.collector_name,
            expected_amount_paise=cc.expected_amount_paise,
            collected_amount_paise=cc.collected_amount_paise,
            status=cc.status,
            payment_id=cc.payment_id,
            notes=cc.notes,
            created_at=cc.created_at,
            collected_at=cc.collected_at,
            reconciled_at=cc.reconciled_at,
        )
        for cc in rows
    ]


@router.post("/api/v1/merchants/{merchant_id}/cash-collections", response_model=CashCollectionOut, status_code=201)
async def create_cash_collection(
    merchant_id: str,
    payload: CashCollectionCreate,
    db: Session = Depends(get_db),
) -> CashCollectionOut:
    m = _get_merchant_or_404(db, merchant_id)
    cust = db.query(Customer).filter(Customer.id == payload.customer_id, Customer.merchant_id == m.id).first()
    if not cust:
        raise HTTPException(status_code=404, detail="Customer not found")

    cc = create_pending_cash_collection(
        db,
        merchant_id=m.id,
        customer_id=cust.id,
        invoice_id=payload.invoice_id,
        expected_amount_paise=payload.expected_amount_paise,
        collector_name=payload.collector_name,
        notes=payload.notes,
    )
    db.commit()
    await ws_manager.broadcast("cash_collection_created", m.id, {"cash_collection_id": cc.id})
    return CashCollectionOut(
        id=cc.id,
        merchant_id=cc.merchant_id,
        customer_id=cc.customer_id,
        customer_name=cust.name,
        invoice_id=cc.invoice_id,
        collector_name=cc.collector_name,
        expected_amount_paise=cc.expected_amount_paise,
        collected_amount_paise=cc.collected_amount_paise,
        status=cc.status,
        payment_id=cc.payment_id,
        notes=cc.notes,
        created_at=cc.created_at,
        collected_at=cc.collected_at,
        reconciled_at=cc.reconciled_at,
    )


@router.post("/api/v1/cash-collections/{collection_id}/record", response_model=CashCollectionOut)
async def record_cash_collection_endpoint(
    collection_id: str,
    payload: CashRecordRequest,
    db: Session = Depends(get_db),
) -> CashCollectionOut:
    cc = db.query(CashCollection).filter(CashCollection.id == collection_id).first()
    if not cc:
        raise HTTPException(status_code=404, detail="Cash collection not found")

    await record_cash_collected(
        db,
        cash_collection=cc,
        collected_amount_paise=payload.collected_amount_paise,
        collector_name=payload.collector_name,
        notes=payload.notes,
    )
    db.commit()
    await ws_manager.broadcast(
        "cash_collected",
        cc.merchant_id,
        {"cash_collection_id": cc.id, "amount_paise": cc.collected_amount_paise},
    )
    cust = db.query(Customer).filter(Customer.id == cc.customer_id).first()
    return CashCollectionOut(
        id=cc.id,
        merchant_id=cc.merchant_id,
        customer_id=cc.customer_id,
        customer_name=cust.name if cust else "",
        invoice_id=cc.invoice_id,
        collector_name=cc.collector_name,
        expected_amount_paise=cc.expected_amount_paise,
        collected_amount_paise=cc.collected_amount_paise,
        status=cc.status,
        payment_id=cc.payment_id,
        notes=cc.notes,
        created_at=cc.created_at,
        collected_at=cc.collected_at,
        reconciled_at=cc.reconciled_at,
    )


@router.post("/api/v1/cash-collections/{collection_id}/reconcile", response_model=CashCollectionOut)
async def reconcile_cash_collection_endpoint(
    collection_id: str,
    payload: CashReconcileRequest | None = None,
    db: Session = Depends(get_db),
) -> CashCollectionOut:
    cc = db.query(CashCollection).filter(CashCollection.id == collection_id).first()
    if not cc:
        raise HTTPException(status_code=404, detail="Cash collection not found")

    reconcile_cash_handover(
        db,
        cash_collection=cc,
        merchant_note=payload.merchant_note if payload else "Cash received from rider.",
    )
    db.commit()
    await ws_manager.broadcast(
        "cash_reconciled",
        cc.merchant_id,
        {"cash_collection_id": cc.id, "amount_paise": cc.collected_amount_paise},
    )
    cust = db.query(Customer).filter(Customer.id == cc.customer_id).first()
    return CashCollectionOut(
        id=cc.id,
        merchant_id=cc.merchant_id,
        customer_id=cc.customer_id,
        customer_name=cust.name if cust else "",
        invoice_id=cc.invoice_id,
        collector_name=cc.collector_name,
        expected_amount_paise=cc.expected_amount_paise,
        collected_amount_paise=cc.collected_amount_paise,
        status=cc.status,
        payment_id=cc.payment_id,
        notes=cc.notes,
        created_at=cc.created_at,
        collected_at=cc.collected_at,
        reconciled_at=cc.reconciled_at,
    )
