import hashlib
import hmac
import logging
from typing import Any

import httpx
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.timezone import now_ist
from app.models.db_models import Conversation, Message
from app.models.enums import MessageChannel, MessageDirection

logger = logging.getLogger(__name__)


def get_or_create_conversation(
    db: Session,
    *,
    merchant_id: str,
    customer_phone: str,
    customer_id: str | None = None,
    channel: str = MessageChannel.SIMULATOR.value,
) -> Conversation:
    conv = (
        db.query(Conversation)
        .filter(
            Conversation.merchant_id == merchant_id,
            Conversation.customer_phone == customer_phone,
        )
        .first()
    )
    if conv:
        if customer_id and not conv.customer_id:
            conv.customer_id = customer_id
        conv.channel = channel
        conv.last_message_at = now_ist()
        db.flush()
        return conv

    conv = Conversation(
        merchant_id=merchant_id,
        customer_id=customer_id,
        customer_phone=customer_phone,
        channel=channel,
        state_json={},
        last_message_at=now_ist(),
    )
    db.add(conv)
    db.flush()
    return conv


def persist_message(
    db: Session,
    *,
    merchant_id: str,
    conversation_id: str,
    direction: str,
    channel: str,
    message_type: str,
    content: str,
    external_message_id: str | None = None,
    metadata: dict[str, Any] | None = None,
) -> Message:
    msg = Message(
        merchant_id=merchant_id,
        conversation_id=conversation_id,
        external_message_id=external_message_id,
        direction=direction,
        channel=channel,
        message_type=message_type,
        content=content,
        metadata_json=metadata or {},
    )
    db.add(msg)
    db.flush()
    return msg


def verify_meta_signature(raw_body: bytes, signature_header: str | None) -> bool:
    settings = get_settings()
    if not settings.whatsapp_app_secret.strip():
        # Allow local testing when app secret is not configured
        return True
    if not signature_header or not signature_header.startswith("sha256="):
        return False
    expected = hmac.new(
        settings.whatsapp_app_secret.encode("utf-8"),
        raw_body,
        hashlib.sha256,
    ).hexdigest()
    provided = signature_header.split("sha256=", 1)[1].strip()
    return hmac.compare_digest(expected, provided)


async def send_live_meta_message(
    *,
    customer_phone: str,
    text: str,
    buttons: list[dict[str, str]] | None = None,
) -> dict[str, Any]:
    """Send message through Meta WhatsApp Cloud API without persisting locally."""
    settings = get_settings()
    if not settings.whatsapp_live_enabled or customer_phone.startswith("demo_"):
        return {"delivered_via": "local_simulator"}

    url = (
        f"https://graph.facebook.com/{settings.whatsapp_api_version}/"
        f"{settings.whatsapp_phone_number_id}/messages"
    )
    headers = {
        "Authorization": f"Bearer {settings.whatsapp_access_token}",
        "Content-Type": "application/json",
    }
    if buttons:
        payload: dict[str, Any] = {
            "messaging_product": "whatsapp",
            "to": customer_phone,
            "type": "interactive",
            "interactive": {
                "type": "button",
                "body": {"text": text[:1024]},
                "action": {
                    "buttons": [
                        {
                            "type": "reply",
                            "reply": {"id": b["id"][:256], "title": b["title"][:20]},
                        }
                        for b in buttons[:3]
                    ]
                },
            },
        }
    else:
        payload = {
            "messaging_product": "whatsapp",
            "to": customer_phone,
            "type": "text",
            "text": {"body": text[:4096]},
        }

    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.post(url, json=payload, headers=headers)
            return {
                "delivered_via": "meta_cloud_api",
                "status_code": resp.status_code,
                "response": resp.json() if resp.content else {},
            }
    except Exception as exc:
        logger.warning("Meta WhatsApp send failed; persisted locally: %s", exc)
        return {"delivered_via": "meta_cloud_api_error", "error": str(exc)}


def _format_twilio_to(phone: str) -> str:
    cleaned = phone.strip()
    if cleaned.startswith("whatsapp:"):
        return cleaned
    if not cleaned.startswith("+"):
        cleaned = f"+{cleaned}"
    return f"whatsapp:{cleaned}"


async def send_live_twilio_message(
    *,
    customer_phone: str,
    text: str,
    buttons: list[dict[str, str]] | None = None,
) -> dict[str, Any]:
    """Send message through Twilio WhatsApp REST API without persisting locally."""
    settings = get_settings()
    if not settings.twilio_live_enabled or customer_phone.startswith("demo_"):
        return {"delivered_via": "local_simulator"}

    body_text = text
    if buttons:
        opts = "\n".join(f"- {b['title']}" for b in buttons[:3])
        body_text = f"{text}\n\nReply with one option:\n{opts}"

    url = f"https://api.twilio.com/2010-04-01/Accounts/{settings.twilio_account_sid}/Messages.json"
    from_wa = _format_twilio_to(settings.twilio_whatsapp_from)
    to_wa = _format_twilio_to(customer_phone)

    try:
        async with httpx.AsyncClient(timeout=12.0) as client:
            resp = await client.post(
                url,
                auth=(settings.twilio_account_sid, settings.twilio_auth_token),
                data={"From": from_wa, "To": to_wa, "Body": body_text[:1600]},
            )
            payload = resp.json() if resp.content else {}
            if resp.status_code >= 400:
                logger.warning(
                    "Twilio WhatsApp send returned %s (from=%s to=%s): %s",
                    resp.status_code,
                    from_wa,
                    to_wa,
                    payload,
                )
            return {
                "delivered_via": "twilio_whatsapp",
                "status_code": resp.status_code,
                "response": payload,
            }
    except Exception as exc:
        logger.warning("Twilio WhatsApp send failed; persisted locally: %s", exc)
        return {"delivered_via": "twilio_whatsapp_error", "error": str(exc)}


async def send_whatsapp_outbound(
    db: Session,
    *,
    merchant_id: str,
    customer_phone: str,
    customer_id: str | None,
    text: str,
    buttons: list[dict[str, str]] | None = None,
    channel: str | None = None,
) -> dict[str, Any]:
    """Send an outbound WhatsApp message (Twilio or Meta if configured, always persisted locally)."""
    settings = get_settings()
    live_configured = settings.twilio_live_enabled or settings.whatsapp_live_enabled
    existing_conv = (
        db.query(Conversation)
        .filter(Conversation.merchant_id == merchant_id, Conversation.customer_phone == customer_phone)
        .first()
    )
    resolved_channel = (
        channel
        or (existing_conv.channel if existing_conv else None)
        or (MessageChannel.WHATSAPP.value if live_configured and not customer_phone.startswith("demo_") else MessageChannel.SIMULATOR.value)
    )
    conv = get_or_create_conversation(
        db,
        merchant_id=merchant_id,
        customer_phone=customer_phone,
        customer_id=customer_id,
        channel=resolved_channel,
    )

    msg_type = "interactive" if buttons else "text"
    if settings.twilio_live_enabled:
        delivery_info = await send_live_twilio_message(
            customer_phone=customer_phone, text=text, buttons=buttons
        )
    else:
        delivery_info = await send_live_meta_message(
            customer_phone=customer_phone, text=text, buttons=buttons
        )

    persist_message(
        db,
        merchant_id=merchant_id,
        conversation_id=conv.id,
        direction=MessageDirection.OUTBOUND.value,
        channel=conv.channel,
        message_type=msg_type,
        content=text,
        metadata={"buttons": buttons or [], "delivery_info": delivery_info},
    )
    conv.last_message_at = now_ist()
    db.flush()
    return delivery_info


async def download_twilio_media(media_url: str) -> tuple[bytes, str] | None:
    """Download incoming WhatsApp voice note / media from Twilio MediaUrl0."""
    settings = get_settings()
    if not settings.twilio_live_enabled:
        return None
    try:
        async with httpx.AsyncClient(timeout=20.0, follow_redirects=True) as client:
            resp = await client.get(
                media_url,
                auth=(settings.twilio_account_sid, settings.twilio_auth_token),
            )
            if resp.status_code != 200:
                return None
            mime = resp.headers.get("content-type", "audio/ogg").split(";")[0].strip()
            return resp.content, mime
    except Exception as exc:
        logger.warning("Failed downloading Twilio media %s: %s", media_url, exc)
        return None


async def download_whatsapp_media(media_id: str) -> tuple[bytes, str] | None:
    """Fetch audio/media bytes from Meta WhatsApp Cloud API when configured."""
    settings = get_settings()
    if not settings.whatsapp_live_enabled:
        return None
    headers = {"Authorization": f"Bearer {settings.whatsapp_access_token}"}
    async with httpx.AsyncClient(timeout=15.0) as client:
        meta_url = f"https://graph.facebook.com/{settings.whatsapp_api_version}/{media_id}"
        info_resp = await client.get(meta_url, headers=headers)
        if info_resp.status_code != 200:
            return None
        info = info_resp.json()
        media_url = info.get("url")
        mime_type = info.get("mime_type", "audio/ogg")
        if not media_url:
            return None
        bin_resp = await client.get(media_url, headers=headers)
        if bin_resp.status_code != 200:
            return None
        return bin_resp.content, mime_type
