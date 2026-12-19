import json
import re

from fastapi import APIRouter, BackgroundTasks, Depends, Form, Header, HTTPException, Query, Request, Response
from sqlalchemy.orm import Session

from app.agent.graph import process_incoming_customer_message
from app.core.config import get_settings
from app.core.database import SessionLocal, get_db
from app.models.db_models import Customer, Merchant, Message
from app.models.enums import MessageChannel
from app.services.whatsapp_client import (
    download_twilio_media,
    download_whatsapp_media,
    send_live_meta_message,
    send_live_twilio_message,
    verify_meta_signature,
)

router = APIRouter(tags=["WhatsApp Cloud API"])


@router.get("/webhooks/whatsapp")
def verify_whatsapp_webhook(
    hub_mode: str | None = Query(default=None, alias="hub.mode"),
    hub_verify_token: str | None = Query(default=None, alias="hub.verify_token"),
    hub_challenge: str | None = Query(default=None, alias="hub.challenge"),
) -> Response:
    settings = get_settings()
    if hub_mode == "subscribe" and hub_verify_token == settings.whatsapp_verify_token and hub_challenge:
        return Response(content=hub_challenge, media_type="text/plain")
    raise HTTPException(status_code=403, detail="Webhook verification failed")


def _resolve_merchant_for_phone(db: Session, phone: str, text: str) -> str:
    join_match = re.match(r"^\s*join\s+([a-z0-9_-]+)\s*$", text.strip().lower())
    if join_match:
        code = join_match.group(1).upper()
        m = db.query(Merchant).filter(Merchant.join_code == code).first()
        if m:
            return m.id

    cust = db.query(Customer).filter(Customer.phone == phone).order_by(Customer.created_at.desc()).first()
    if cust:
        return cust.merchant_id

    default_m = db.query(Merchant).filter(Merchant.is_active.is_(True)).first()
    return default_m.id if default_m else "anita01"


@router.post("/webhooks/whatsapp")
async def receive_whatsapp_webhook(
    request: Request,
    x_hub_signature_256: str | None = Header(default=None, alias="X-Hub-Signature-256"),
    db: Session = Depends(get_db),
) -> dict:
    raw_body = await request.body()
    if not verify_meta_signature(raw_body, x_hub_signature_256):
        raise HTTPException(status_code=401, detail="Invalid X-Hub-Signature-256")

    payload = json.loads(raw_body.decode("utf-8"))
    processed = 0
    ignored_duplicates = 0

    for entry in payload.get("entry", []):
        for change in entry.get("changes", []):
            value = change.get("value", {})
            for msg in value.get("messages", []):
                ext_id = msg.get("id")
                if ext_id:
                    existing = db.query(Message).filter(Message.external_message_id == ext_id).first()
                    if existing:
                        ignored_duplicates += 1
                        continue

                sender_phone = msg.get("from", "")
                m_type = msg.get("type", "text")
                text = ""
                button_id = None
                audio_bytes = None
                audio_mime = "audio/ogg"

                if m_type == "text":
                    text = msg.get("text", {}).get("body", "")
                elif m_type == "interactive":
                    inter = msg.get("interactive", {})
                    if inter.get("type") == "button_reply":
                        br = inter.get("button_reply", {})
                        button_id = br.get("id")
                        text = br.get("title", button_id or "")
                    elif inter.get("type") == "list_reply":
                        lr = inter.get("list_reply", {})
                        button_id = lr.get("id")
                        text = lr.get("title", button_id or "")
                elif m_type == "audio":
                    audio_obj = msg.get("audio", {})
                    media_id = audio_obj.get("id")
                    audio_mime = audio_obj.get("mime_type", "audio/ogg")
                    if media_id:
                        downloaded = await download_whatsapp_media(media_id)
                        if downloaded:
                            audio_bytes, audio_mime = downloaded
                    text = "[Voice Note]"
                else:
                    text = f"[{m_type} message]"

                merchant_id = _resolve_merchant_for_phone(db, sender_phone, text)
                agent_res = await process_incoming_customer_message(
                    db,
                    merchant_id=merchant_id,
                    phone=sender_phone,
                    message=text,
                    channel=MessageChannel.WHATSAPP.value,
                    message_type=m_type,
                    button_id=button_id,
                    external_message_id=ext_id,
                    audio_bytes=audio_bytes,
                    audio_mime_type=audio_mime,
                )

                if get_settings().whatsapp_live_enabled:
                    await send_live_meta_message(
                        customer_phone=sender_phone,
                        text=agent_res["reply_text"],
                        buttons=agent_res.get("reply_buttons") or None,
                    )

                processed += 1

    return {"status": "ok", "processed": processed, "ignored_duplicates": ignored_duplicates}


async def _process_twilio_background(
    *,
    sender_phone: str,
    body_text: str,
    message_sid: str | None,
    media_url: str | None,
    media_content_type: str | None,
) -> None:
    db = SessionLocal()
    try:
        if message_sid:
            existing = db.query(Message).filter(Message.external_message_id == message_sid).first()
            if existing:
                return

        m_type = "text"
        audio_bytes = None
        audio_mime = "audio/ogg"
        effective_text = body_text.strip()

        if media_url and media_content_type and media_content_type.startswith("audio/"):
            m_type = "audio"
            downloaded = await download_twilio_media(media_url)
            if downloaded:
                audio_bytes, audio_mime = downloaded
            else:
                audio_mime = media_content_type
            if not effective_text:
                effective_text = "[Voice Note]"

        merchant_id = _resolve_merchant_for_phone(db, sender_phone, effective_text)
        agent_res = await process_incoming_customer_message(
            db,
            merchant_id=merchant_id,
            phone=sender_phone,
            message=effective_text,
            channel=MessageChannel.WHATSAPP.value,
            message_type=m_type,
            external_message_id=message_sid,
            audio_bytes=audio_bytes,
            audio_mime_type=audio_mime,
        )

        if get_settings().twilio_live_enabled:
            await send_live_twilio_message(
                customer_phone=sender_phone,
                text=agent_res["reply_text"],
                buttons=agent_res.get("reply_buttons") or None,
            )
    finally:
        db.close()


@router.post("/webhooks/twilio")
async def receive_twilio_whatsapp_webhook(
    background_tasks: BackgroundTasks,
    From: str = Form(...),
    Body: str = Form(""),
    MessageSid: str | None = Form(None),
    NumMedia: str = Form("0"),
    MediaUrl0: str | None = Form(None),
    MediaContentType0: str | None = Form(None),
    db: Session = Depends(get_db),
) -> Response:
    """Twilio WhatsApp webhook (acknowledges immediately within 15s and runs agent async)."""
    if MessageSid:
        existing = db.query(Message).filter(Message.external_message_id == MessageSid).first()
        if existing:
            return Response(content="<Response></Response>", media_type="application/xml")

    sender_phone = From.replace("whatsapp:", "").strip()
    has_media = int(NumMedia or "0") > 0

    background_tasks.add_task(
        _process_twilio_background,
        sender_phone=sender_phone,
        body_text=Body,
        message_sid=MessageSid,
        media_url=MediaUrl0 if has_media else None,
        media_content_type=MediaContentType0 if has_media else None,
    )
    return Response(content="<Response></Response>", media_type="application/xml")
