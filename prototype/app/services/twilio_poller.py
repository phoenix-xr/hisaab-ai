import asyncio
import logging
import os
import re

import httpx
from sqlalchemy.orm import Session

from app.agent.graph import process_incoming_customer_message
from app.api.whatsapp import _resolve_merchant_for_phone
from app.core.config import get_settings
from app.core.database import SessionLocal
from app.models.db_models import Merchant, Message
from app.models.enums import MessageChannel
from app.services.whatsapp_client import download_twilio_media, send_live_twilio_message

logger = logging.getLogger(__name__)


async def _fetch_twilio_inbound_messages() -> list[dict]:
    settings = get_settings()
    if not settings.twilio_live_enabled:
        return []
    url = f"https://api.twilio.com/2010-04-01/Accounts/{settings.twilio_account_sid}/Messages.json"
    params = {"PageSize": 25}
    async with httpx.AsyncClient(timeout=12.0) as client:
        resp = await client.get(
            url,
            auth=(settings.twilio_account_sid, settings.twilio_auth_token),
            params=params,
        )
        if resp.status_code != 200:
            logger.warning("Twilio poll failed (%s): %s", resp.status_code, resp.text[:200])
            return []
        data = resp.json()
        return [
            m
            for m in data.get("messages", [])
            if m.get("direction") == "inbound" and str(m.get("from", "")).startswith("whatsapp:")
        ]


async def _fetch_twilio_audio_for_message(message_sid: str) -> tuple[bytes, str] | None:
    settings = get_settings()
    media_list_url = (
        f"https://api.twilio.com/2010-04-01/Accounts/{settings.twilio_account_sid}/"
        f"Messages/{message_sid}/Media.json"
    )
    async with httpx.AsyncClient(timeout=12.0) as client:
        resp = await client.get(
            media_list_url,
            auth=(settings.twilio_account_sid, settings.twilio_auth_token),
        )
        if resp.status_code != 200:
            return None
        media_items = resp.json().get("media_list", [])
        for item in media_items:
            ctype = str(item.get("content_type", ""))
            if ctype.startswith("audio/"):
                uri = str(item.get("uri", ""))
                if uri.endswith(".json"):
                    uri = uri[:-5]
                media_url = f"https://api.twilio.com{uri}"
                return await download_twilio_media(media_url)
    return None


def _is_sandbox_join_command(db: Session, text: str) -> bool:
    match = re.match(r"^\s*join\s+([a-z0-9_-]+)\s*$", text.strip().lower())
    if not match:
        return False
    code = match.group(1).upper()
    merchant = db.query(Merchant).filter(Merchant.join_code == code).first()
    # If it matches an actual merchant join code (like ANITA01), let the agent process it;
    # otherwise it is a Twilio Sandbox join keyword (like "join happy-tiger"), so ignore it.
    return merchant is None


async def process_polled_twilio_messages(
    messages: list[dict],
    seen_sids: set[str],
) -> int:
    """Process any unseen inbound Twilio WhatsApp messages oldest-first."""
    processed_count = 0
    # Twilio returns newest first; process oldest-first so multi-message turns stay in order
    for msg in reversed(messages):
        sid = msg.get("sid")
        if not sid or sid in seen_sids:
            continue
        seen_sids.add(sid)

        sender_raw = str(msg.get("from", ""))
        sender_phone = sender_raw.replace("whatsapp:", "").strip()
        body_text = str(msg.get("body") or "").strip()
        num_media = int(msg.get("num_media") or 0)

        db = SessionLocal()
        try:
            existing = db.query(Message).filter(Message.external_message_id == sid).first()
            if existing:
                continue

            if body_text and _is_sandbox_join_command(db, body_text):
                continue

            m_type = "text"
            audio_bytes = None
            audio_mime = "audio/ogg"
            effective_text = body_text

            if num_media > 0:
                downloaded = await _fetch_twilio_audio_for_message(sid)
                if downloaded:
                    audio_bytes, audio_mime = downloaded
                    m_type = "audio"
                    if not effective_text:
                        effective_text = "[Voice Note]"

            if not effective_text and not audio_bytes:
                continue

            merchant_id = _resolve_merchant_for_phone(db, sender_phone, effective_text)
            agent_res = await process_incoming_customer_message(
                db,
                merchant_id=merchant_id,
                phone=sender_phone,
                message=effective_text,
                channel=MessageChannel.WHATSAPP.value,
                message_type=m_type,
                external_message_id=sid,
                audio_bytes=audio_bytes,
                audio_mime_type=audio_mime,
            )

            await send_live_twilio_message(
                customer_phone=sender_phone,
                text=agent_res["reply_text"],
                buttons=agent_res.get("reply_buttons") or None,
            )
            processed_count += 1
        except Exception as exc:
            logger.exception("Error processing polled Twilio message %s: %s", sid, exc)
        finally:
            db.close()

    return processed_count


async def run_twilio_poller(stop_event: asyncio.Event) -> None:
    """Background loop that polls Twilio's REST API for inbound WhatsApp messages (no ngrok needed)."""
    settings = get_settings()
    if not settings.twilio_live_enabled or not settings.twilio_poll_enabled:
        return
    if os.environ.get("PYTEST_CURRENT_TEST") or os.environ.get("VERCEL") or os.environ.get("VERCEL_ENV"):
        return

    seen_sids: set[str] = set()
    # Seed seen_sids on startup so historical messages from before server boot are not re-replied
    try:
        initial = await _fetch_twilio_inbound_messages()
        for m in initial:
            if m.get("sid"):
                seen_sids.add(m["sid"])
        logger.info("Twilio inbound poller started (tracking %d existing inbound messages).", len(seen_sids))
    except Exception as exc:
        logger.warning("Twilio initial poll failed: %s", exc)

    interval = max(1.5, float(settings.twilio_poll_interval_seconds))
    while not stop_event.is_set():
        try:
            await asyncio.wait_for(stop_event.wait(), timeout=interval)
            break
        except asyncio.TimeoutError:
            pass

        try:
            msgs = await _fetch_twilio_inbound_messages()
            if msgs:
                await process_polled_twilio_messages(msgs, seen_sids)
        except Exception as exc:
            logger.warning("Twilio poll iteration error: %s", exc)
