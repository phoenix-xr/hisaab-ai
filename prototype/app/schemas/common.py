from datetime import date, datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field


class ORMModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class HealthResponse(BaseModel):
    status: str = "ok"
    app_name: str
    ai_mode: Literal["gemini", "deterministic_fallback"]
    llm_model: str
    whatsapp_live_enabled: bool
    payment_provider: str
    timezone: str
    current_time_ist: datetime


class DemoResetResponse(BaseModel):
    status: str
    merchant_id: str
    join_code: str
    active_subscribers: int
    today_prep_count: int
    friday_prep_count: int
    demo_customer_phone: str
    message: str


class ActionResult(BaseModel):
    ok: bool
    message: str
    data: dict[str, Any] = Field(default_factory=dict)
