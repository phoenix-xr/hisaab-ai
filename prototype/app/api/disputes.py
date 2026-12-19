from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.api.dashboard import _get_merchant_or_404
from app.core.database import get_db
from app.core.ws import ws_manager
from app.models.db_models import Customer, Delivery, DeliveryEvidence, Dispute
from app.schemas.dashboard import DisputeEvidenceRequest, DisputeOut, DisputeResolveRequest
from app.services.dispute import request_rider_details, resolve_dispute

router = APIRouter(prefix="/api/v1", tags=["Dispute Resolution Centre"])


def _dispute_to_out(db: Session, d: Dispute, cust: Customer | None) -> DisputeOut:
    ev_rows = (
        db.query(DeliveryEvidence)
        .filter((DeliveryEvidence.dispute_id == d.id) | (DeliveryEvidence.delivery_id == d.delivery_id))
        .order_by(DeliveryEvidence.created_at.asc())
        .all()
    )
    evidence = [
        {
            "id": e.id,
            "evidence_type": e.evidence_type,
            "source": e.source,
            "payload": e.payload,
            "is_sample": e.is_sample,
            "created_at": e.created_at.isoformat(),
        }
        for e in ev_rows
    ]
    delivery = db.query(Delivery).filter(Delivery.id == d.delivery_id).first()
    return DisputeOut(
        id=d.id,
        merchant_id=d.merchant_id,
        customer_id=d.customer_id,
        customer_name=cust.name if cust else "",
        delivery_id=d.delivery_id,
        order_date=delivery.delivery_date if delivery else None,
        invoice_id=d.invoice_id,
        ordered_quantity=d.ordered_quantity,
        rider_claimed_quantity=d.rider_claimed_quantity,
        customer_claimed_quantity=d.customer_claimed_quantity,
        disputed_amount_paise=d.disputed_amount_paise,
        customer_complaint=d.customer_complaint,
        rider_response=d.rider_response,
        ai_summary=d.ai_summary,
        ai_suggested_action=d.ai_suggested_action,
        status=d.status,
        resolution_action=d.resolution_action,
        resolution_note=d.resolution_note,
        resolved_billable_quantity=d.resolved_billable_quantity,
        evidence=evidence,
        created_at=d.created_at,
        resolved_at=d.resolved_at,
    )


@router.get("/merchants/{merchant_id}/disputes", response_model=list[DisputeOut])
def list_disputes(
    merchant_id: str,
    status: str | None = None,
    db: Session = Depends(get_db),
) -> list[DisputeOut]:
    m = _get_merchant_or_404(db, merchant_id)
    q = db.query(Dispute).filter(Dispute.merchant_id == m.id)
    if status:
        q = q.filter(Dispute.status == status)
    rows = q.order_by(Dispute.created_at.desc()).all()
    cust_map = {c.id: c for c in db.query(Customer).filter(Customer.merchant_id == m.id).all()}
    return [_dispute_to_out(db, d, cust_map.get(d.customer_id)) for d in rows]


@router.get("/disputes/{dispute_id}", response_model=DisputeOut)
def get_dispute(dispute_id: str, db: Session = Depends(get_db)) -> DisputeOut:
    d = db.query(Dispute).filter(Dispute.id == dispute_id).first()
    if not d:
        raise HTTPException(status_code=404, detail="Dispute not found")
    cust = db.query(Customer).filter(Customer.id == d.customer_id).first()
    return _dispute_to_out(db, d, cust)


@router.post("/disputes/{dispute_id}/request-rider-details", response_model=DisputeOut)
async def post_request_rider_details(
    dispute_id: str,
    payload: DisputeEvidenceRequest,
    db: Session = Depends(get_db),
) -> DisputeOut:
    d = db.query(Dispute).filter(Dispute.id == dispute_id).first()
    if not d:
        raise HTTPException(status_code=404, detail="Dispute not found")
    request_rider_details(
        db,
        dispute=d,
        rider_response=payload.rider_response,
        location_note=payload.location_note,
        delivery_pin=payload.delivery_pin,
        photo_url=payload.photo_url,
    )
    db.commit()
    await ws_manager.broadcast("dispute_updated", d.merchant_id, {"dispute_id": d.id, "status": d.status})
    cust = db.query(Customer).filter(Customer.id == d.customer_id).first()
    return _dispute_to_out(db, d, cust)


@router.post("/disputes/{dispute_id}/resolve")
async def post_resolve_dispute(
    dispute_id: str,
    payload: DisputeResolveRequest,
    db: Session = Depends(get_db),
) -> dict:
    d = db.query(Dispute).filter(Dispute.id == dispute_id).first()
    if not d:
        raise HTTPException(status_code=404, detail="Dispute not found")

    res = await resolve_dispute(
        db,
        dispute=d,
        action=payload.action,
        resolution_note=payload.resolution_note,
        credit_paise=payload.credit_paise,
    )
    db.commit()
    cust = db.query(Customer).filter(Customer.id == d.customer_id).first()
    daily_inv = res.get("daily_invoice")
    monthly_inv = res.get("monthly_invoice")
    link_info = res.get("payment_link")

    await ws_manager.broadcast(
        "dispute_resolved",
        d.merchant_id,
        {
            "dispute_id": d.id,
            "action": payload.action,
            "invoice_id": (daily_inv or monthly_inv).id if (daily_inv or monthly_inv) else None,
            "outstanding_paise": (daily_inv or monthly_inv).outstanding_paise if (daily_inv or monthly_inv) else 0,
        },
    )

    return {
        "dispute": _dispute_to_out(db, d, cust),
        "daily_invoice_id": daily_inv.id if daily_inv else None,
        "daily_invoice_total_paise": daily_inv.total_payable_paise if daily_inv else None,
        "daily_invoice_outstanding_paise": daily_inv.outstanding_paise if daily_inv else None,
        "monthly_invoice_id": monthly_inv.id if monthly_inv else None,
        "monthly_invoice_outstanding_paise": monthly_inv.outstanding_paise if monthly_inv else None,
        "payment_link": link_info,
    }
