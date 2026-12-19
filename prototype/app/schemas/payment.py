from datetime import datetime
from typing import Any

from pydantic import BaseModel, Field

from app.schemas.common import ORMModel


class InvoiceItemOut(ORMModel):
    id: str
    delivery_id: str | None = None
    item_type: str
    description: str
    quantity: int
    unit_price_paise: int
    amount_paise: int
    is_on_hold: bool


class InvoiceOut(ORMModel):
    id: str
    invoice_number: str
    merchant_id: str
    customer_id: str
    customer_name: str = ""
    billing_period: str
    scope: str
    subtotal_paise: int
    credit_paise: int
    advance_applied_paise: int
    disputed_hold_paise: int
    total_payable_paise: int
    paid_paise: int
    outstanding_paise: int
    status: str
    payment_reference: str | None = None
    payment_link: str | None = None
    items: list[InvoiceItemOut] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime


class GeneratePaymentLinkRequest(BaseModel):
    invoice_id: str
    channel: str = Field(default="PAYTM_UPI", pattern="^(PAYTM_UPI|GPAY_VIA_PAYTM)$")


class PaymentSimulateWebhookRequest(BaseModel):
    payment_reference: str
    invoice_number: str | None = None
    transaction_id: str
    amount_paise: int = Field(..., gt=0)
    status: str = Field(default="SUCCESS", pattern="^(SUCCESS|FAILED|PENDING)$")
    payment_channel: str = Field(default="GPAY_VIA_PAYTM", pattern="^(PAYTM_UPI|GPAY_VIA_PAYTM)$")
    signature: str | None = None


class PaymentOut(ORMModel):
    id: str
    merchant_id: str
    customer_id: str
    customer_name: str = ""
    invoice_id: str
    payment_reference: str
    provider: str
    provider_transaction_id: str | None = None
    payment_channel: str
    mode: str
    amount_paise: int
    status: str
    is_digital_paytm_volume: bool
    created_at: datetime
    verified_at: datetime | None = None


class CashCollectionCreate(BaseModel):
    customer_id: str
    invoice_id: str | None = None
    expected_amount_paise: int = Field(..., gt=0)
    collector_name: str = "Ramesh Rider"
    notes: str = ""


class CashRecordRequest(BaseModel):
    collected_amount_paise: int = Field(..., gt=0)
    collector_name: str = "Ramesh Rider"
    notes: str = ""


class CashReconcileRequest(BaseModel):
    merchant_note: str = "Cash received from rider and verified."


class CashCollectionOut(ORMModel):
    id: str
    merchant_id: str
    customer_id: str
    customer_name: str = ""
    invoice_id: str | None = None
    collector_name: str
    expected_amount_paise: int
    collected_amount_paise: int
    status: str
    payment_id: str | None = None
    notes: str | None = None
    created_at: datetime
    collected_at: datetime | None = None
    reconciled_at: datetime | None = None
