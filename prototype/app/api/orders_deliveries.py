from datetime import date

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.api.dashboard import _get_merchant_or_404
from app.core.database import get_db
from app.core.ws import ws_manager
from app.models.db_models import Customer, Delivery, OrderChangeRequest, SubscriptionPlan
from app.schemas.dashboard import (
    ApprovalDecisionRequest,
    CustomerDeliveryConfirmRequest,
    DeliveryOut,
    DeliveryStatusUpdate,
    OrderChangeRequestOut,
    PlanRescheduleRequest,
    PlanRescheduleResponse,
    RiderReportRequest,
)
from app.services.delivery import (
    handle_customer_delivery_confirmation,
    rider_report_delivered,
    update_delivery_status,
)
from app.services.orders import decide_change_request, reschedule_plan_date

router = APIRouter(prefix="/api/v1", tags=["Orders & Deliveries"])


def _delivery_to_out(d: Delivery, cust: Customer | None) -> DeliveryOut:
    return DeliveryOut(
        id=d.id,
        merchant_id=d.merchant_id,
        customer_id=d.customer_id,
        customer_name=cust.name if cust else "",
        customer_phone=cust.phone if cust else "",
        delivery_address=cust.address if cust else "",
        subscription_id=d.subscription_id,
        delivery_date=d.delivery_date,
        meal_slot=d.meal_slot,
        planned_quantity=d.planned_quantity,
        unit_price_paise=d.unit_price_paise,
        rider_reported_quantity=d.rider_reported_quantity,
        customer_confirmed_quantity=d.customer_confirmed_quantity,
        billable_quantity=d.billable_quantity,
        status=d.status,
        rescheduled_to_date=d.rescheduled_to_date,
        rescheduled_from_date=d.rescheduled_from_date,
        rider_name=d.rider_name,
        rider_reported_at=d.rider_reported_at,
        customer_confirmed_at=d.customer_confirmed_at,
        notes=d.notes,
    )


@router.get("/merchants/{merchant_id}/deliveries", response_model=list[DeliveryOut])
def list_deliveries(
    merchant_id: str,
    target_date: date | None = None,
    status: str | None = None,
    customer_id: str | None = None,
    db: Session = Depends(get_db),
) -> list[DeliveryOut]:
    m = _get_merchant_or_404(db, merchant_id)
    q = db.query(Delivery).filter(Delivery.merchant_id == m.id)
    if target_date:
        q = q.filter(Delivery.delivery_date == target_date)
    if status:
        q = q.filter(Delivery.status == status)
    if customer_id:
        q = q.filter(Delivery.customer_id == customer_id)

    rows = q.order_by(Delivery.delivery_date.asc(), Delivery.customer_id.asc()).limit(250).all()
    cust_map = {c.id: c for c in db.query(Customer).filter(Customer.merchant_id == m.id).all()}
    return [_delivery_to_out(d, cust_map.get(d.customer_id)) for d in rows]


@router.patch("/deliveries/{delivery_id}/status", response_model=DeliveryOut)
async def patch_delivery_status(
    delivery_id: str,
    payload: DeliveryStatusUpdate,
    db: Session = Depends(get_db),
) -> DeliveryOut:
    delivery = db.query(Delivery).filter(Delivery.id == delivery_id).first()
    if not delivery:
        raise HTTPException(status_code=404, detail="Delivery not found")
    try:
        update_delivery_status(
            db,
            delivery=delivery,
            status=payload.status,
            rider_name=payload.rider_name,
            rider_reported_quantity=payload.rider_reported_quantity,
            notes=payload.notes,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    db.commit()
    await ws_manager.broadcast(
        "delivery_status_updated",
        delivery.merchant_id,
        {"delivery_id": delivery.id, "status": delivery.status},
    )
    cust = db.query(Customer).filter(Customer.id == delivery.customer_id).first()
    return _delivery_to_out(delivery, cust)


@router.post("/deliveries/{delivery_id}/rider-report", response_model=DeliveryOut)
async def post_rider_delivery_report(
    delivery_id: str,
    payload: RiderReportRequest,
    db: Session = Depends(get_db),
) -> DeliveryOut:
    delivery = db.query(Delivery).filter(Delivery.id == delivery_id).first()
    if not delivery:
        raise HTTPException(status_code=404, detail="Delivery not found")

    await rider_report_delivered(
        db,
        delivery=delivery,
        rider_name=payload.rider_name,
        delivered_quantity=payload.delivered_quantity,
        delivery_pin=payload.delivery_pin,
        location_note=payload.location_note,
        photo_url=payload.photo_url,
        notes=payload.notes,
    )
    db.commit()
    await ws_manager.broadcast(
        "rider_reported_delivered",
        delivery.merchant_id,
        {
            "delivery_id": delivery.id,
            "customer_id": delivery.customer_id,
            "rider_reported_quantity": delivery.rider_reported_quantity,
        },
    )
    cust = db.query(Customer).filter(Customer.id == delivery.customer_id).first()
    return _delivery_to_out(delivery, cust)


@router.post("/deliveries/{delivery_id}/customer-confirm")
async def post_customer_confirm(
    delivery_id: str,
    payload: CustomerDeliveryConfirmRequest,
    db: Session = Depends(get_db),
) -> dict:
    delivery = db.query(Delivery).filter(Delivery.id == delivery_id).first()
    if not delivery:
        raise HTTPException(status_code=404, detail="Delivery not found")

    res = await handle_customer_delivery_confirmation(
        db,
        delivery=delivery,
        outcome=payload.outcome,
        received_quantity=payload.received_quantity,
        complaint=payload.complaint,
    )
    db.commit()
    await ws_manager.broadcast(
        "delivery_customer_feedback",
        delivery.merchant_id,
        res,
    )
    return res


@router.get("/merchants/{merchant_id}/approvals", response_model=list[OrderChangeRequestOut])
def list_approvals(
    merchant_id: str,
    status: str | None = None,
    db: Session = Depends(get_db),
) -> list[OrderChangeRequestOut]:
    m = _get_merchant_or_404(db, merchant_id)
    q = db.query(OrderChangeRequest).filter(OrderChangeRequest.merchant_id == m.id)
    if status:
        q = q.filter(OrderChangeRequest.status == status)
    rows = q.order_by(OrderChangeRequest.created_at.desc()).all()
    cust_map = {c.id: c.name for c in db.query(Customer).filter(Customer.merchant_id == m.id).all()}
    return [
        OrderChangeRequestOut(
            id=r.id,
            merchant_id=r.merchant_id,
            customer_id=r.customer_id,
            customer_name=cust_map.get(r.customer_id, ""),
            subscription_id=r.subscription_id,
            delivery_id=r.delivery_id,
            request_type=r.request_type,
            target_date=r.target_date,
            end_date=r.end_date,
            original_quantity=r.original_quantity,
            requested_quantity=r.requested_quantity,
            reason=r.reason,
            status=r.status,
            merchant_note=r.merchant_note,
            created_at=r.created_at,
            decided_at=r.decided_at,
        )
        for r in rows
    ]


@router.post("/approvals/{request_id}/decide", response_model=OrderChangeRequestOut)
async def decide_approval(
    request_id: str,
    payload: ApprovalDecisionRequest,
    db: Session = Depends(get_db),
) -> OrderChangeRequestOut:
    req = db.query(OrderChangeRequest).filter(OrderChangeRequest.id == request_id).first()
    if not req:
        raise HTTPException(status_code=404, detail="Approval request not found")

    await decide_change_request(
        db,
        req=req,
        approve=payload.approve,
        merchant_note=payload.merchant_note,
    )
    db.commit()
    await ws_manager.broadcast(
        "order_change_decided",
        req.merchant_id,
        {
            "request_id": req.id,
            "status": req.status,
            "target_date": req.target_date.isoformat(),
            "requested_quantity": req.requested_quantity,
        },
    )
    cust = db.query(Customer).filter(Customer.id == req.customer_id).first()
    return OrderChangeRequestOut(
        id=req.id,
        merchant_id=req.merchant_id,
        customer_id=req.customer_id,
        customer_name=cust.name if cust else "",
        subscription_id=req.subscription_id,
        delivery_id=req.delivery_id,
        request_type=req.request_type,
        target_date=req.target_date,
        end_date=req.end_date,
        original_quantity=req.original_quantity,
        requested_quantity=req.requested_quantity,
        reason=req.reason,
        status=req.status,
        merchant_note=req.merchant_note,
        created_at=req.created_at,
        decided_at=req.decided_at,
    )


@router.post("/plans/{plan_id}/reschedule", response_model=PlanRescheduleResponse)
async def reschedule_plan_schedule(
    plan_id: str,
    payload: PlanRescheduleRequest,
    db: Session = Depends(get_db),
) -> PlanRescheduleResponse:
    plan = db.query(SubscriptionPlan).filter(SubscriptionPlan.id == plan_id).first()
    if not plan:
        raise HTTPException(status_code=404, detail="Subscription plan not found")
    try:
        res = await reschedule_plan_date(
            db,
            plan=plan,
            from_date=payload.from_date,
            to_date=payload.to_date,
            reason=payload.reason,
            notify_customers=payload.notify_customers,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    db.commit()
    await ws_manager.broadcast(
        "plan_schedule_shifted",
        plan.merchant_id,
        {
            "plan_id": plan.id,
            "from_date": payload.from_date.isoformat(),
            "to_date": payload.to_date.isoformat(),
            "shifted_count": res["shifted_count"],
        },
    )
    return PlanRescheduleResponse(**res)
