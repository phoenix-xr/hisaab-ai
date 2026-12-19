from fastapi import APIRouter, Depends, File, Form, UploadFile
from sqlalchemy.orm import Session

from app.agent.graph import process_incoming_customer_message
from app.core.database import get_db
from app.models.enums import MessageChannel
from app.schemas.whatsapp import SimulatorWhatsAppRequest, SimulatorWhatsAppResponse

router = APIRouter(prefix="/api/v1/simulator", tags=["WhatsApp Simulator"])


@router.post("/whatsapp", response_model=SimulatorWhatsAppResponse)
async def simulate_whatsapp_message(
    payload: SimulatorWhatsAppRequest,
    db: Session = Depends(get_db),
) -> SimulatorWhatsAppResponse:
    res = await process_incoming_customer_message(
        db,
        merchant_id=payload.merchant_id,
        phone=payload.phone,
        message=payload.message,
        channel=MessageChannel.SIMULATOR.value,
        message_type=payload.message_type,
        button_id=payload.button_id,
        audio_transcript=payload.audio_transcript,
    )
    return SimulatorWhatsAppResponse(**res)


@router.post("/whatsapp/voice", response_model=SimulatorWhatsAppResponse)
async def simulate_whatsapp_voice_note(
    merchant_id: str = Form("anita01"),
    phone: str = Form("demo_customer_01"),
    fallback_transcript: str = Form(""),
    audio: UploadFile = File(...),
    db: Session = Depends(get_db),
) -> SimulatorWhatsAppResponse:
    audio_bytes = await audio.read()
    res = await process_incoming_customer_message(
        db,
        merchant_id=merchant_id,
        phone=phone,
        message=fallback_transcript or "[Voice Note]",
        channel=MessageChannel.SIMULATOR.value,
        message_type="audio",
        audio_bytes=audio_bytes,
        audio_mime_type=audio.content_type or "audio/ogg",
        audio_transcript=fallback_transcript or None,
    )
    return SimulatorWhatsAppResponse(**res)
