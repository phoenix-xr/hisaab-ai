from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.database import get_db
from app.core.timezone import now_ist
from app.core.ws import ws_manager
from app.schemas.common import DemoResetResponse, HealthResponse
from app.services.seed import seed_demo_data

router = APIRouter(tags=["Health & Demo"])


@router.get("/")
def root_status() -> dict[str, str]:
    settings = get_settings()
    return {
        "status": "ok",
        "service": settings.app_name,
        "ai_mode": settings.ai_mode,
        "health": "/health",
        "docs": "/docs",
    }


@router.get("/health", response_model=HealthResponse)
def health_check() -> HealthResponse:
    settings = get_settings()
    return HealthResponse(
        status="ok",
        app_name=settings.app_name,
        ai_mode=settings.ai_mode,
        llm_model=settings.gemini_model,
        whatsapp_live_enabled=settings.whatsapp_live_enabled,
        payment_provider=settings.payment_provider,
        timezone=settings.timezone,
        current_time_ist=now_ist(),
    )


@router.post("/api/v1/demo/reset", response_model=DemoResetResponse)
async def reset_demo_database(db: Session = Depends(get_db)) -> DemoResetResponse:
    info = seed_demo_data(db, reset=True)
    await ws_manager.broadcast("demo_reset", info["merchant_id"], info)
    return DemoResetResponse(
        status="reset_complete",
        merchant_id=info["merchant_id"],
        join_code=info["join_code"],
        active_subscribers=info["active_subscribers"],
        today_prep_count=info["today_prep_count"],
        friday_prep_count=info["friday_prep_count"],
        demo_customer_phone=info["demo_customer_phone"],
        message="Anita's Tiffins demo state reset with 48 active subscribers and clean Golden Demo Flow.",
    )
