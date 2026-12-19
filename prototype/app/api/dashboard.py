from datetime import timedelta
import re

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.timezone import next_weekday, today_ist
from app.core.ws import ws_manager
from app.models.db_models import (
    AuditLog,
    CashCollection,
    Conversation,
    Customer,
    Delivery,
    Dispute,
    Invoice,
    Merchant,
    Message,
    OrderChangeRequest,
    Payment,
    Subscription,
    SubscriptionPlan,
)
from app.models.enums import (
    ApprovalStatus,
    CashCollectionStatus,
    DeliveryStatus,
    DisputeStatus,
    PaymentMode,
    PaymentStatus,
    SubscriptionStatus,
)
from app.schemas.dashboard import (
    AuditLogOut,
    ConversationOut,
    CustomerCreate,
    CustomerOut,
    DashboardOverviewOut,
    MerchantCreate,
    MerchantOut,
    MessageOut,
    SubscriptionCreate,
    SubscriptionOut,
    SubscriptionPlanCreate,
    SubscriptionPlanOut,
)
from app.services.audit import record_audit
from app.services.orders import create_subscription_for_customer
from app.services.whatsapp_client import send_whatsapp_outbound

router = APIRouter(prefix="/api/v1", tags=["Merchant Dashboard"])


def _get_merchant_or_404(db: Session, merchant_id: str) -> Merchant:
    merchant = (
        db.query(Merchant)
        .filter((Merchant.id == merchant_id) | (Merchant.join_code == merchant_id.upper()))
        .first()
    )
    if not merchant:
        raise HTTPException(status_code=404, detail=f"Merchant '{merchant_id}' not found")
    return merchant


def _merchant_to_out(m: Merchant) -> MerchantOut:
    invite_msg = f"JOIN {m.join_code}"
    return MerchantOut(
        id=m.id,
        join_code=m.join_code,
        business_name=m.business_name,
        owner_name=m.owner_name,
        category=m.category,
        phone=m.phone,
        service_area=m.service_area,
        business_hours=m.business_hours,
        payment_preferences=m.payment_preferences or {},
        is_active=m.is_active,
        invite_message=invite_msg,
        whatsapp_invite_link=f"https://wa.me/{re.sub(r'[^0-9]', '', m.phone)}?text=JOIN%20{m.join_code}",
        created_at=m.created_at,
    )


@router.get("/merchants", response_model=list[MerchantOut])
def list_merchants(db: Session = Depends(get_db)) -> list[MerchantOut]:
    rows = db.query(Merchant).order_by(Merchant.created_at.asc()).all()
    return [_merchant_to_out(m) for m in rows]


@router.post("/merchants", response_model=MerchantOut, status_code=201)
def create_merchant(payload: MerchantCreate, db: Session = Depends(get_db)) -> MerchantOut:
    code = payload.join_code.upper().strip()
    existing = db.query(Merchant).filter(Merchant.join_code == code).first()
    if existing:
        raise HTTPException(status_code=409, detail=f"Join code '{code}' already exists")

    merchant = Merchant(
        id=code.lower(),
        join_code=code,
        business_name=payload.business_name,
        owner_name=payload.owner_name,
        category=payload.category,
        phone=payload.phone,
        service_area=payload.service_area,
        business_hours=payload.business_hours,
        payment_preferences=payload.payment_preferences,
    )
    db.add(merchant)
    db.flush()
    record_audit(
        db,
        merchant_id=merchant.id,
        actor_type="MERCHANT",
        actor_id=merchant.id,
        action="MERCHANT_ONBOARDED",
        entity_type="merchant",
        entity_id=merchant.id,
        summary=f"Created merchant {merchant.business_name} (join code: {merchant.join_code}).",
    )
    db.commit()
    return _merchant_to_out(merchant)


@router.get("/merchants/{merchant_id}", response_model=MerchantOut)
def get_merchant(merchant_id: str, db: Session = Depends(get_db)) -> MerchantOut:
    return _merchant_to_out(_get_merchant_or_404(db, merchant_id))


class MerchantUpdateRequest(BaseModel):
    business_name: str | None = None
    owner_name: str | None = None
    category: str | None = None
    phone: str | None = None
    service_area: str | None = None
    business_hours: str | None = None
    payment_preferences: dict | None = None


@router.patch("/merchants/{merchant_id}", response_model=MerchantOut)
def update_merchant(merchant_id: str, payload: MerchantUpdateRequest, db: Session = Depends(get_db)) -> MerchantOut:
    m = _get_merchant_or_404(db, merchant_id)
    for field, val in payload.model_dump(exclude_none=True).items():
        setattr(m, field, val)
    db.flush()
    record_audit(
        db,
        merchant_id=m.id,
        actor_type="MERCHANT",
        actor_id=m.id,
        action="MERCHANT_UPDATED",
        entity_type="merchant",
        entity_id=m.id,
        summary=f"Updated business profile for {m.business_name}.",
    )
    db.commit()
    return _merchant_to_out(m)


@router.get("/merchants/{merchant_id}/plans", response_model=list[SubscriptionPlanOut])
def list_plans(merchant_id: str, db: Session = Depends(get_db)) -> list[SubscriptionPlan]:
    m = _get_merchant_or_404(db, merchant_id)
    return db.query(SubscriptionPlan).filter(SubscriptionPlan.merchant_id == m.id).all()


class PlanUpdateRequest(BaseModel):
    name: str | None = None
    price_paise: int | None = Field(default=None, gt=0)
    delivery_days: list[int] | None = None
    delivery_time: str | None = None
    modification_cutoff_time: str | None = None
    is_active: bool | None = None


@router.patch("/plans/{plan_id}", response_model=SubscriptionPlanOut)
def update_plan(plan_id: str, payload: PlanUpdateRequest, db: Session = Depends(get_db)) -> SubscriptionPlan:
    plan = db.query(SubscriptionPlan).filter(SubscriptionPlan.id == plan_id).first()
    if not plan:
        raise HTTPException(status_code=404, detail="Plan not found")
    for field, val in payload.model_dump(exclude_none=True).items():
        setattr(plan, field, val)
    db.flush()
    record_audit(
        db,
        merchant_id=plan.merchant_id,
        actor_type="MERCHANT",
        actor_id=plan.merchant_id,
        action="PLAN_UPDATED",
        entity_type="subscription_plan",
        entity_id=plan.id,
        summary=f"Updated plan {plan.name} (active={plan.is_active}, price=₹{plan.price_paise / 100:.0f}).",
    )
    db.commit()
    return plan


@router.post("/merchants/{merchant_id}/plans", response_model=SubscriptionPlanOut, status_code=201)
def create_plan(merchant_id: str, payload: SubscriptionPlanCreate, db: Session = Depends(get_db)) -> SubscriptionPlan:
    m = _get_merchant_or_404(db, merchant_id)
    plan = SubscriptionPlan(merchant_id=m.id, **payload.model_dump())
    db.add(plan)
    db.flush()
    record_audit(
        db,
        merchant_id=m.id,
        actor_type="MERCHANT",
        actor_id=m.id,
        action="PLAN_CREATED",
        entity_type="subscription_plan",
        entity_id=plan.id,
        summary=f"Created subscription plan {plan.name} at ₹{plan.price_paise / 100:.0f}.",
    )
    db.commit()
    return plan


@router.get("/merchants/{merchant_id}/overview", response_model=DashboardOverviewOut)
def get_dashboard_overview(merchant_id: str, db: Session = Depends(get_db)) -> DashboardOverviewOut:
    m = _get_merchant_or_404(db, merchant_id)
    today = today_ist()
    tomorrow = today + timedelta(days=1)
    friday = next_weekday(4, from_date=today, allow_same_day=True)

    active_subs = (
        db.query(Subscription)
        .filter(Subscription.merchant_id == m.id, Subscription.status == SubscriptionStatus.ACTIVE.value)
        .count()
    )

    def _prep_for_day(d) -> int:
        val = (
            db.query(func.coalesce(func.sum(Delivery.planned_quantity), 0))
            .filter(
                Delivery.merchant_id == m.id,
                Delivery.delivery_date == d,
                Delivery.status.notin_(
                    [
                        DeliveryStatus.SKIPPED.value,
                        DeliveryStatus.CANCELLED.value,
                        DeliveryStatus.RESCHEDULED.value,
                    ]
                ),
            )
            .scalar()
        )
        return int(val or 0)

    today_deliveries = (
        db.query(Delivery)
        .filter(
            Delivery.merchant_id == m.id,
            Delivery.delivery_date == today,
            Delivery.status.notin_(
                [
                    DeliveryStatus.SKIPPED.value,
                    DeliveryStatus.CANCELLED.value,
                    DeliveryStatus.RESCHEDULED.value,
                ]
            ),
        )
        .all()
    )
    today_revenue_paise = sum(d.billable_quantity * d.unit_price_paise for d in today_deliveries)

    month_prefix = today.strftime("%Y-%m")
    monthly_invoices = (
        db.query(Invoice)
        .filter(
            Invoice.merchant_id == m.id,
            Invoice.scope == "MONTHLY",
            Invoice.billing_period == month_prefix,
        )
        .all()
    )
    monthly_billed = sum(inv.total_payable_paise for inv in monthly_invoices)
    outstanding_amount = sum(inv.outstanding_paise for inv in monthly_invoices)

    paytm_collected = int(
        db.query(func.coalesce(func.sum(Payment.amount_paise), 0))
        .filter(
            Payment.merchant_id == m.id,
            Payment.status == PaymentStatus.SUCCESS.value,
            Payment.is_digital_paytm_volume.is_(True),
        )
        .scalar()
        or 0
    )
    cash_collected = int(
        db.query(func.coalesce(func.sum(Payment.amount_paise), 0))
        .filter(
            Payment.merchant_id == m.id,
            Payment.status == PaymentStatus.SUCCESS.value,
            Payment.mode == PaymentMode.CASH.value,
        )
        .scalar()
        or 0
    )
    pending_cash_handovers = int(
        db.query(func.coalesce(func.sum(CashCollection.collected_amount_paise), 0))
        .filter(
            CashCollection.merchant_id == m.id,
            CashCollection.status == CashCollectionStatus.COLLECTED_BY_RIDER.value,
        )
        .scalar()
        or 0
    )
    pending_disputes = (
        db.query(Dispute)
        .filter(
            Dispute.merchant_id == m.id,
            Dispute.status.in_(
                [
                    DisputeStatus.OPEN.value,
                    DisputeStatus.AWAITING_RIDER_INFO.value,
                    DisputeStatus.AWAITING_CUSTOMER_INFO.value,
                ]
            ),
        )
        .count()
    )
    pending_approvals = (
        db.query(OrderChangeRequest)
        .filter(
            OrderChangeRequest.merchant_id == m.id,
            OrderChangeRequest.status == ApprovalStatus.PENDING.value,
        )
        .count()
    )

    return DashboardOverviewOut(
        merchant_id=m.id,
        business_name=m.business_name,
        total_active_subscribers=active_subs,
        today_date=today,
        today_preparation_count=_prep_for_day(today),
        tomorrow_date=tomorrow,
        tomorrow_preparation_count=_prep_for_day(tomorrow),
        friday_date=friday,
        friday_preparation_count=_prep_for_day(friday),
        today_revenue_paise=today_revenue_paise,
        monthly_billed_paise=monthly_billed,
        total_collected_paise=paytm_collected + cash_collected,
        outstanding_amount_paise=outstanding_amount,
        cash_collections_paise=cash_collected,
        paytm_collections_paise=paytm_collected,
        pending_cash_handovers_paise=pending_cash_handovers,
        pending_disputes=pending_disputes,
        pending_approval_requests=pending_approvals,
    )


@router.get("/merchants/{merchant_id}/analytics")
def get_analytics(merchant_id: str, db: Session = Depends(get_db)) -> dict:
    overview = get_dashboard_overview(merchant_id, db)
    total = overview.total_collected_paise
    paytm_share = round((overview.paytm_collections_paise / total) * 100, 2) if total > 0 else 0.0
    cash_share = round((overview.cash_collections_paise / total) * 100, 2) if total > 0 else 0.0
    return {
        "merchant_id": overview.merchant_id,
        "paytm_collections_paise": overview.paytm_collections_paise,
        "cash_collections_paise": overview.cash_collections_paise,
        "total_collected_paise": total,
        "paytm_mix_percent": paytm_share,
        "cash_mix_percent": cash_share,
        "monthly_billed_paise": overview.monthly_billed_paise,
        "outstanding_amount_paise": overview.outstanding_amount_paise,
        "saas_plan_inr_per_month": 299,
    }


@router.get("/merchants/{merchant_id}/customers", response_model=list[CustomerOut])
def list_customers(merchant_id: str, db: Session = Depends(get_db)) -> list[Customer]:
    m = _get_merchant_or_404(db, merchant_id)
    return db.query(Customer).filter(Customer.merchant_id == m.id).order_by(Customer.created_at.asc()).all()


@router.post("/merchants/{merchant_id}/customers", response_model=CustomerOut, status_code=201)
def create_customer(merchant_id: str, payload: CustomerCreate, db: Session = Depends(get_db)) -> Customer:
    m = _get_merchant_or_404(db, merchant_id)
    existing = db.query(Customer).filter(Customer.merchant_id == m.id, Customer.phone == payload.phone).first()
    if existing:
        raise HTTPException(status_code=409, detail="Customer with this phone already exists for this merchant")
    cust = Customer(merchant_id=m.id, **payload.model_dump())
    db.add(cust)
    db.commit()
    return cust


class MerchantCustomerMessageRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=2000)


@router.post("/merchants/{merchant_id}/customers/{customer_id}/message")
async def send_merchant_message_to_customer(
    merchant_id: str,
    customer_id: str,
    payload: MerchantCustomerMessageRequest,
    db: Session = Depends(get_db),
) -> dict:
    m = _get_merchant_or_404(db, merchant_id)
    cust = db.query(Customer).filter(Customer.id == customer_id, Customer.merchant_id == m.id).first()
    if not cust:
        raise HTTPException(status_code=404, detail="Customer not found")

    delivery_info = await send_whatsapp_outbound(
        db,
        merchant_id=m.id,
        customer_phone=cust.phone,
        customer_id=cust.id,
        text=payload.message.strip(),
    )
    record_audit(
        db,
        merchant_id=m.id,
        actor_type="MERCHANT",
        actor_id=m.id,
        action="MERCHANT_MESSAGE_SENT",
        entity_type="customer",
        entity_id=cust.id,
        summary=f"Merchant sent WhatsApp message to {cust.name}: {payload.message.strip()[:80]}",
    )
    db.commit()
    await ws_manager.broadcast(
        "whatsapp_message_processed",
        m.id,
        {"customer_id": cust.id, "customer_phone": cust.phone, "source": "merchant_outbound"},
    )
    return {"ok": True, "customer_id": cust.id, "delivery_info": delivery_info}


@router.get("/merchants/{merchant_id}/subscriptions", response_model=list[SubscriptionOut])
def list_subscriptions(merchant_id: str, db: Session = Depends(get_db)) -> list[Subscription]:
    m = _get_merchant_or_404(db, merchant_id)
    return db.query(Subscription).filter(Subscription.merchant_id == m.id).all()


@router.post("/merchants/{merchant_id}/subscriptions", response_model=SubscriptionOut, status_code=201)
async def create_subscription(merchant_id: str, payload: SubscriptionCreate, db: Session = Depends(get_db)) -> Subscription:
    m = _get_merchant_or_404(db, merchant_id)
    cust = db.query(Customer).filter(Customer.id == payload.customer_id, Customer.merchant_id == m.id).first()
    plan = db.query(SubscriptionPlan).filter(SubscriptionPlan.id == payload.plan_id, SubscriptionPlan.merchant_id == m.id).first()
    if not cust or not plan:
        raise HTTPException(status_code=404, detail="Customer or plan not found")
    sub = create_subscription_for_customer(
        db,
        merchant=m,
        customer=cust,
        plan=plan,
        default_quantity=payload.default_quantity,
        start_date=payload.start_date,
    )
    db.commit()
    await ws_manager.broadcast("subscription_created", m.id, {"subscription_id": sub.id, "customer_id": cust.id})
    return sub


@router.get("/merchants/{merchant_id}/conversations", response_model=list[ConversationOut])
def list_conversations(merchant_id: str, db: Session = Depends(get_db)) -> list[ConversationOut]:
    m = _get_merchant_or_404(db, merchant_id)
    convs = (
        db.query(Conversation)
        .filter(Conversation.merchant_id == m.id)
        .order_by(Conversation.last_message_at.desc())
        .all()
    )
    cust_map = {c.id: c.name for c in db.query(Customer).filter(Customer.merchant_id == m.id).all()}
    return [
        ConversationOut(
            id=c.id,
            merchant_id=c.merchant_id,
            customer_id=c.customer_id,
            customer_name=cust_map.get(c.customer_id) if c.customer_id else None,
            customer_phone=c.customer_phone,
            channel=c.channel,
            state_json=c.state_json or {},
            last_message_at=c.last_message_at,
        )
        for c in convs
    ]


@router.get("/conversations/{conversation_id}/messages", response_model=list[MessageOut])
def list_conversation_messages(conversation_id: str, db: Session = Depends(get_db)) -> list[Message]:
    return (
        db.query(Message)
        .filter(Message.conversation_id == conversation_id)
        .order_by(Message.created_at.asc())
        .all()
    )


@router.get("/merchants/{merchant_id}/audit-logs", response_model=list[AuditLogOut])
def list_audit_logs(merchant_id: str, limit: int = 50, db: Session = Depends(get_db)) -> list[AuditLog]:
    m = _get_merchant_or_404(db, merchant_id)
    return (
        db.query(AuditLog)
        .filter(AuditLog.merchant_id == m.id)
        .order_by(AuditLog.created_at.desc())
        .limit(limit)
        .all()
    )
