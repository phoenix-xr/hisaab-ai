from datetime import date, datetime
from typing import Any

from pydantic import BaseModel, Field

from app.schemas.common import ORMModel


class MerchantCreate(BaseModel):
    join_code: str = Field(..., min_length=3, max_length=32, examples=["ANITA02"])
    business_name: str = Field(..., examples=["Sharma's Homestyle Tiffins"])
    owner_name: str = Field(..., examples=["Sunita Sharma"])
    category: str = Field(default="tiffin")
    phone: str = Field(..., examples=["+919810012345"])
    service_area: str = Field(..., examples=["Sector 62, Noida"])
    business_hours: str = Field(default="08:00 - 21:00")
    payment_preferences: dict[str, Any] = Field(default_factory=lambda: {"upi": True, "cash": True, "paytm_preferred": True})


class MerchantOut(ORMModel):
    id: str
    join_code: str
    business_name: str
    owner_name: str
    category: str
    phone: str
    service_area: str
    business_hours: str
    payment_preferences: dict[str, Any]
    is_active: bool
    invite_message: str = ""
    whatsapp_invite_link: str = ""
    created_at: datetime


class SubscriptionPlanCreate(BaseModel):
    name: str = Field(..., examples=["Monthly Lunch"])
    meal_slot: str = Field(default="lunch")
    price_paise: int = Field(..., gt=0, examples=[10000])
    delivery_days: list[int] = Field(default_factory=lambda: [0, 1, 2, 3, 4])
    delivery_time: str = Field(default="13:00")
    modification_cutoff_time: str = Field(default="09:00")
    billing_cycle: str = Field(default="monthly")
    billing_type: str = Field(default="postpaid")
    payment_modes: list[str] = Field(default_factory=lambda: ["UPI", "CASH"])


class SubscriptionPlanOut(ORMModel):
    id: str
    merchant_id: str
    name: str
    meal_slot: str
    price_paise: int
    delivery_days: list[int]
    delivery_time: str
    modification_cutoff_time: str
    billing_cycle: str
    billing_type: str
    payment_modes: list[str]
    is_active: bool


class CustomerCreate(BaseModel):
    name: str
    phone: str
    address: str
    preferred_payment_mode: str = "UPI"
    advance_balance_paise: int = 0


class CustomerOut(ORMModel):
    id: str
    merchant_id: str
    name: str
    phone: str
    address: str
    preferred_payment_mode: str
    advance_balance_paise: int
    is_onboarded: bool
    created_at: datetime


class SubscriptionCreate(BaseModel):
    customer_id: str
    plan_id: str
    default_quantity: int = Field(default=1, ge=1)
    start_date: date


class SubscriptionOut(ORMModel):
    id: str
    merchant_id: str
    customer_id: str
    plan_id: str
    default_quantity: int
    start_date: date
    status: str
    paused_from: date | None = None
    paused_until: date | None = None


class DeliveryOut(ORMModel):
    id: str
    merchant_id: str
    customer_id: str
    customer_name: str = ""
    customer_phone: str = ""
    delivery_address: str = ""
    subscription_id: str
    delivery_date: date
    meal_slot: str
    planned_quantity: int
    unit_price_paise: int
    rider_reported_quantity: int | None = None
    customer_confirmed_quantity: int | None = None
    billable_quantity: int
    status: str
    rescheduled_to_date: date | None = None
    rescheduled_from_date: date | None = None
    rider_name: str | None = None
    rider_reported_at: datetime | None = None
    customer_confirmed_at: datetime | None = None
    notes: str | None = None


class PlanRescheduleRequest(BaseModel):
    from_date: date
    to_date: date
    reason: str = ""
    notify_customers: bool = True


class PlanRescheduleResponse(BaseModel):
    ok: bool = True
    plan_id: str
    plan_name: str
    from_date: date
    to_date: date
    shifted_count: int
    notified_customers: int
    message: str


class DeliveryStatusUpdate(BaseModel):
    status: str
    rider_name: str | None = None
    rider_reported_quantity: int | None = Field(default=None, ge=0)
    notes: str | None = None


class RiderReportRequest(BaseModel):
    rider_name: str = "Ramesh Rider"
    delivered_quantity: int = Field(..., ge=0)
    delivery_pin: str = "4821"
    location_note: str = "Sector 18, Noida Gate"
    photo_url: str = "https://demo.hisaab.ai/evidence/sample-tiffin-handover.jpg"
    notes: str = "Handed over at reception"


class CustomerDeliveryConfirmRequest(BaseModel):
    outcome: str = Field(..., pattern="^(RECEIVED|NOT_RECEIVED|INCORRECT_QUANTITY)$")
    received_quantity: int | None = Field(default=None, ge=0)
    complaint: str | None = None


class OrderChangeRequestOut(ORMModel):
    id: str
    merchant_id: str
    customer_id: str
    customer_name: str = ""
    subscription_id: str
    delivery_id: str | None = None
    request_type: str
    target_date: date
    end_date: date | None = None
    original_quantity: int
    requested_quantity: int
    reason: str
    status: str
    merchant_note: str | None = None
    created_at: datetime
    decided_at: datetime | None = None


class ApprovalDecisionRequest(BaseModel):
    approve: bool
    merchant_note: str = ""


class DisputeEvidenceRequest(BaseModel):
    rider_response: str = "Rider confirms delivering 3 lunch boxes in sealed bag; left 2 at guard desk by mistake."
    location_note: str = "Gate 2, Sector 18, Noida"
    delivery_pin: str = "4821"
    photo_url: str = "https://demo.hisaab.ai/evidence/sample-handover-proof.jpg"


class DisputeResolveRequest(BaseModel):
    action: str = Field(
        ...,
        pattern="^(SEND_REPLACEMENT|REMOVE_DISPUTED_CHARGE|BILL_ONLY_RECEIVED_QUANTITY|REQUEST_ADDITIONAL_INFO|ISSUE_CREDIT|REJECT_CLAIM)$",
    )
    resolution_note: str = ""
    credit_paise: int = Field(default=0, ge=0)


class DisputeOut(ORMModel):
    id: str
    merchant_id: str
    customer_id: str
    customer_name: str = ""
    delivery_id: str
    order_date: date | None = None
    invoice_id: str | None = None
    ordered_quantity: int
    rider_claimed_quantity: int
    customer_claimed_quantity: int
    disputed_amount_paise: int
    customer_complaint: str
    rider_response: str | None = None
    ai_summary: str
    ai_suggested_action: str
    status: str
    resolution_action: str | None = None
    resolution_note: str | None = None
    resolved_billable_quantity: int | None = None
    evidence: list[dict[str, Any]] = Field(default_factory=list)
    created_at: datetime
    resolved_at: datetime | None = None


class DashboardOverviewOut(BaseModel):
    merchant_id: str
    business_name: str
    total_active_subscribers: int
    today_date: date
    today_preparation_count: int
    tomorrow_date: date
    tomorrow_preparation_count: int
    friday_date: date
    friday_preparation_count: int
    today_revenue_paise: int
    monthly_billed_paise: int
    total_collected_paise: int
    outstanding_amount_paise: int
    cash_collections_paise: int
    paytm_collections_paise: int
    pending_cash_handovers_paise: int
    pending_disputes: int
    pending_approval_requests: int


class AuditLogOut(ORMModel):
    id: str
    merchant_id: str
    actor_type: str
    actor_id: str
    action: str
    entity_type: str
    entity_id: str
    summary: str
    details_json: dict[str, Any]
    created_at: datetime


class ConversationOut(ORMModel):
    id: str
    merchant_id: str
    customer_id: str | None = None
    customer_name: str | None = None
    customer_phone: str
    channel: str
    state_json: dict[str, Any]
    last_message_at: datetime


class MessageOut(ORMModel):
    id: str
    merchant_id: str
    conversation_id: str
    direction: str
    channel: str
    message_type: str
    content: str
    metadata_json: dict[str, Any]
    created_at: datetime
