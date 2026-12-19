from typing import Any

from pydantic import BaseModel, Field


class SimulatorWhatsAppRequest(BaseModel):
    merchant_id: str = Field(..., examples=["anita01"])
    phone: str = Field(..., examples=["demo_customer_01"])
    message: str = Field(..., examples=["Friday ko do bhejna"])
    message_type: str = Field(default="text", pattern="^(text|audio|interactive)$")
    button_id: str | None = None
    audio_transcript: str | None = None


class SimulatorWhatsAppResponse(BaseModel):
    ok: bool
    merchant_id: str
    customer_id: str | None = None
    customer_phone: str
    ai_mode: str
    intent: str
    reply_text: str
    reply_buttons: list[dict[str, str]] = Field(default_factory=list)
    tool_executed: str | None = None
    needs_clarification: bool = False
    awaiting_confirmation: bool = False
    state_snapshot: dict[str, Any] = Field(default_factory=dict)
