from typing import Any, Literal, TypedDict

from pydantic import BaseModel, Field


class IntentOutput(BaseModel):
    intent: Literal[
        "JOIN_MERCHANT",
        "ONBOARDING_INPUT",
        "QUANTITY_CHANGE",
        "SKIP_DELIVERY",
        "PAUSE_SUBSCRIPTION",
        "RESUME_SUBSCRIPTION",
        "GET_UPCOMING_DELIVERIES",
        "GET_INVOICE",
        "GET_BALANCE",
        "GET_PAYMENT_HISTORY",
        "GET_ACCOUNT_INFO",
        "PAYMENT_LINK",
        "CASH_PAYMENT",
        "PAYMENT_CLAIM",
        "REPORT_DELIVERY_ISSUE",
        "CONFIRM_DELIVERY",
        "CHECK_DISPUTE_STATUS",
        "CONFIRM_ACTION",
        "CANCEL_ACTION",
        "CLARIFICATION_CHOICE",
        "ESCALATE_TO_MERCHANT",
        "GREETING",
        "UNKNOWN",
    ] = "UNKNOWN"
    join_code: str | None = None
    target_date_iso: str | None = None
    end_date_iso: str | None = None
    quantity_number: int | None = None
    quantity_mode: Literal["total", "extra", "ambiguous", "received"] | None = None
    clarification_choice: Literal["total", "extra"] | None = None
    complaint_text: str | None = None
    claimed_amount_inr: int | None = None
    onboarding_data: dict[str, Any] = Field(default_factory=dict)
    reply_language: Literal["en", "hi", "hinglish"] = "hinglish"
    confidence: float = 0.9


class AgentGraphState(TypedDict, total=False):
    # Input
    merchant_id: str
    customer_phone: str
    channel: str
    raw_message: str
    message_type: str
    button_id: str | None
    ai_mode: str

    # Context
    merchant_ctx: dict[str, Any]
    customer_ctx: dict[str, Any] | None
    subscription_ctx: dict[str, Any] | None
    conv_state: dict[str, Any]

    # NLU & validation
    parsed: dict[str, Any]
    intent: str
    needs_clarification: bool
    awaiting_confirmation: bool
    validation_error: str | None

    # Execution & response
    tool_executed: str | None
    tool_result: dict[str, Any]
    dashboard_event: dict[str, Any] | None
    reply_text: str
    reply_buttons: list[dict[str, str]]
    updated_conv_state: dict[str, Any]
