import asyncio
import logging
import re
from datetime import date, timedelta

from google import genai
from google.genai import types

from app.agent.state import IntentOutput
from app.core.config import get_settings
from app.core.timezone import next_weekday, resolve_relative_date, today_ist

logger = logging.getLogger(__name__)

WORD_NUMBERS = {
    "ek": 1,
    "one": 1,
    "do": 2,
    "two": 2,
    "teen": 3,
    "three": 3,
    "char": 4,
    "chaar": 4,
    "four": 4,
    "paanch": 5,
    "five": 5,
}


def _extract_number(text: str) -> int | None:
    digit_match = re.search(r"\b(\d+)\b", text)
    if digit_match:
        return int(digit_match.group(1))
    lowered = text.lower()
    for word, val in WORD_NUMBERS.items():
        if re.search(rf"\b{word}\b", lowered):
            return val
    return None


def _create_gemini_client() -> genai.Client | None:
    """Create a Google GenAI client using Vertex AI (API key or ADC) or Gemini Developer API key."""
    settings = get_settings()
    api_key = settings.gemini_api_key.strip()
    if api_key:
        if settings.google_genai_use_vertexai or api_key.startswith("AQ."):
            return genai.Client(vertexai=True, api_key=api_key)
        return genai.Client(api_key=api_key)
    if settings.vertex_ai_configured:
        return genai.Client(
            vertexai=True,
            project=settings.google_cloud_project.strip(),
            location=settings.google_cloud_location.strip(),
        )
    return None


async def transcribe_voice_note(audio_bytes: bytes, mime_type: str = "audio/ogg") -> str | None:
    """Transcribe a WhatsApp voice note using Gemini multimodal when configured."""
    settings = get_settings()
    client = _create_gemini_client()
    if settings.ai_mode != "gemini" or not client:
        return None
    try:
        resp = await asyncio.to_thread(
            client.models.generate_content,
            model=settings.gemini_model,
            contents=[
                types.Part.from_bytes(data=audio_bytes, mime_type=mime_type),
                "Transcribe this Indian customer WhatsApp voice note verbatim in Hinglish/Hindi/English. Return ONLY the transcript text.",
            ],
        )
        text = (resp.text or "").strip()
        return text or None
    except Exception as exc:
        logger.warning("Gemini voice note transcription failed: %s", exc)
        return None


def deterministic_extract_intent(
    text: str,
    *,
    button_id: str | None = None,
    conv_state: dict | None = None,
    reference_date: date | None = None,
) -> IntentOutput:
    """Deterministic NLU fallback supporting English, Hindi, Hinglish, and interactive buttons."""
    ref = reference_date or today_ist()
    conv_state = conv_state or {}
    raw = text.strip()
    lowered = raw.lower()

    # 1. Interactive button IDs
    if button_id:
        if button_id.startswith("CONFIRM_RECEIVED:"):
            return IntentOutput(intent="CONFIRM_DELIVERY", quantity_mode="received", onboarding_data={"delivery_id": button_id.split(":", 1)[1], "outcome": "RECEIVED"})
        if button_id.startswith("CONFIRM_NOT_RECEIVED:"):
            return IntentOutput(intent="REPORT_DELIVERY_ISSUE", quantity_number=0, quantity_mode="received", complaint_text="Order not received", onboarding_data={"delivery_id": button_id.split(":", 1)[1], "outcome": "NOT_RECEIVED"})
        if button_id.startswith("CONFIRM_INCORRECT:"):
            return IntentOutput(intent="REPORT_DELIVERY_ISSUE", quantity_mode="received", complaint_text="Incorrect quantity received", onboarding_data={"delivery_id": button_id.split(":", 1)[1], "outcome": "INCORRECT_QUANTITY"})
        if button_id == "CLARIFY_TOTAL":
            return IntentOutput(intent="CLARIFICATION_CHOICE", clarification_choice="total")
        if button_id == "CLARIFY_EXTRA":
            return IntentOutput(intent="CLARIFICATION_CHOICE", clarification_choice="extra")
        if button_id == "CONFIRM_YES":
            return IntentOutput(intent="CONFIRM_ACTION")
        if button_id == "CONFIRM_NO":
            return IntentOutput(intent="CANCEL_ACTION")

    # 2. JOIN <CODE>
    join_match = re.match(r"^\s*join\s+([a-z0-9_-]+)\s*$", lowered)
    if join_match:
        return IntentOutput(intent="JOIN_MERCHANT", join_code=join_match.group(1).upper())

    # 3. Active onboarding step
    if conv_state.get("onboarding_step"):
        if lowered in {"yes", "haan", "ha", "confirm", "ok", "theek hai", "kar do"} and conv_state.get("onboarding_step") == "confirm":
            return IntentOutput(intent="CONFIRM_ACTION")
        if lowered in {"no", "nahi", "cancel"} and conv_state.get("onboarding_step") == "confirm":
            return IntentOutput(intent="CANCEL_ACTION")
        return IntentOutput(intent="ONBOARDING_INPUT", onboarding_data={"raw_input": raw})

    # 4. Pending clarification state
    if conv_state.get("pending_clarification"):
        if any(tok in lowered for tok in ["extra", "additional", "aur", "jyada", "zyada", "2 extra", "two extra"]):
            return IntentOutput(intent="CLARIFICATION_CHOICE", clarification_choice="extra")
        if any(tok in lowered for tok in ["total", "kul", "in total", "2 total", "two total"]):
            return IntentOutput(intent="CLARIFICATION_CHOICE", clarification_choice="total")

    # 5. Pending confirmation state
    if conv_state.get("pending_confirmation"):
        if lowered in {"yes", "haan", "ha", "han", "ok", "okay", "confirm", "theek hai", "kar do", "submit", "ji"}:
            return IntentOutput(intent="CONFIRM_ACTION")
        if lowered in {"no", "nahi", "na", "cancel", "mat karo", "rehne do"}:
            return IntentOutput(intent="CANCEL_ACTION")

    # 6. Pending delivery issue quantity follow-up
    if conv_state.get("pending_dispute_delivery_id"):
        num = _extract_number(lowered)
        if num is not None:
            return IntentOutput(
                intent="REPORT_DELIVERY_ISSUE",
                quantity_number=num,
                quantity_mode="received",
                complaint_text=raw,
                onboarding_data={"delivery_id": conv_state["pending_dispute_delivery_id"], "outcome": "INCORRECT_QUANTITY"},
            )

    # 7. Dispute / delivery issue phrases
    if any(
        tok in lowered
        for tok in [
            "nahi mila",
            "not received",
            "didn't receive",
            "did not receive",
            "sirf ek",
            "only 1",
            "only one",
            "ek hi aaya",
            "sirf",
            "missing",
            "kam aaya",
            "incorrect quantity",
            "wrong quantity",
        ]
    ):
        num = _extract_number(lowered)
        if "nahi mila" in lowered or "not received" in lowered:
            num = 0
        resolved = resolve_relative_date(lowered, ref)
        return IntentOutput(
            intent="REPORT_DELIVERY_ISSUE",
            target_date_iso=resolved.isoformat() if resolved else None,
            quantity_number=num if num is not None else 1,
            quantity_mode="received",
            complaint_text=raw,
        )

    if any(tok in lowered for tok in ["dispute status", "ticket status", "complaint status"]):
        return IntentOutput(intent="CHECK_DISPUTE_STATUS")

    if any(tok in lowered for tok in ["received", "mil gaya", "aa gaya"]) and not any(tok in lowered for tok in ["not", "nahi", "only", "sirf"]):
        return IntentOutput(intent="CONFIRM_DELIVERY", quantity_mode="received")

    # 8. Payment claim ("Maine already 500 diye the")
    if any(tok in lowered for tok in ["already", "de chuka", "diye the", "paid already", "bhej diya tha", "gpay kiya tha"]):
        amt = _extract_number(lowered)
        return IntentOutput(intent="PAYMENT_CLAIM", claimed_amount_inr=amt, complaint_text=raw)

    # 9. Cash payment
    if any(tok in lowered for tok in ["cash", "nakad"]):
        return IntentOutput(intent="CASH_PAYMENT")

    # 10. Payment link
    if any(tok in lowered for tok in ["payment link", "paytm link", "pay online", "pay now", "gpay", "upi link", "link bhejo"]):
        return IntentOutput(intent="PAYMENT_LINK")

    # 11. Invoice / Balance / Payment History / Account Info queries
    if any(tok in lowered for tok in ["payment history", "payments made", "transactions", "kitna pay kiya", "kitne paise diye"]):
        return IntentOutput(intent="GET_PAYMENT_HISTORY")
    if any(tok in lowered for tok in ["address", "cutoff", "cut-off", "my plan", "meri plan", "advance", "kitne tiffin", "how many meals", "skipped"]):
        return IntentOutput(intent="GET_ACCOUNT_INFO")
    if any(tok in lowered for tok in ["kitna paisa", "baaki", "balance", "due", "outstanding", "kitna dena", "remaining"]):
        return IntentOutput(intent="GET_BALANCE")
    if any(tok in lowered for tok in ["bill", "invoice", "hisaab"]):
        return IntentOutput(intent="GET_INVOICE")

    # 12. Upcoming deliveries
    if any(tok in lowered for tok in ["schedule", "upcoming", "deliveries", "next delivery", "kab aayega"]):
        return IntentOutput(intent="GET_UPCOMING_DELIVERIES")

    # 13. Pause / Resume
    if any(tok in lowered for tok in ["bahar hu", "bahar hoon", "out of station", "pause", "band kar", "vacation", "travel"]):
        if "next week" in lowered or "agle hafte" in lowered:
            next_mon = next_weekday(0, from_date=ref + timedelta(days=1), allow_same_day=True)
            next_sun = next_mon + timedelta(days=6)
            return IntentOutput(
                intent="PAUSE_SUBSCRIPTION",
                target_date_iso=next_mon.isoformat(),
                end_date_iso=next_sun.isoformat(),
            )
        start = resolve_relative_date(lowered, ref) or (ref + timedelta(days=1))
        return IntentOutput(intent="PAUSE_SUBSCRIPTION", target_date_iso=start.isoformat())

    if any(tok in lowered for tok in ["fir start", "phir start", "resume", "wapas start", "chalu kar", "dobara start"]):
        start = resolve_relative_date(lowered, ref) or next_weekday(0, from_date=ref, allow_same_day=True)
        return IntentOutput(intent="RESUME_SUBSCRIPTION", target_date_iso=start.isoformat())

    # 14. Skip delivery ("Kal lunch mat bhejna", "skip tomorrow")
    if any(tok in lowered for tok in ["mat bhejna", "skip", "nahi chahiye", "cancel today", "cancel tomorrow"]):
        target = resolve_relative_date(lowered, ref) or (ref + timedelta(days=1))
        return IntentOutput(intent="SKIP_DELIVERY", target_date_iso=target.isoformat())

    # 15. Quantity change ("Friday ko do bhejna", "Aaj ek extra tiffin bhej dena")
    num = _extract_number(lowered)
    if num is not None or any(tok in lowered for tok in ["extra", "tiffin", "lunch", "bhejna", "bhej dena"]):
        target = resolve_relative_date(lowered, ref) or ref
        qty = num or 1
        if any(tok in lowered for tok in ["extra", "additional", "aur", "add"]):
            mode = "extra"
        elif any(tok in lowered for tok in ["total", "kul", "in total"]):
            mode = "total"
        else:
            mode = "ambiguous"
        return IntentOutput(
            intent="QUANTITY_CHANGE",
            target_date_iso=target.isoformat(),
            quantity_number=qty,
            quantity_mode=mode,
        )

    # 16. New subscription onboarding trigger
    if any(tok in lowered for tok in ["start karni hai", "subscribe", "new plan", "lunch service", "join"]):
        return IntentOutput(intent="ONBOARDING_INPUT", onboarding_data={"start_trigger": True})

    # 17. Greeting / Escalation
    if any(tok in lowered for tok in ["hi", "hello", "namaste", "hey"]):
        return IntentOutput(intent="GREETING")

    if any(tok in lowered for tok in ["talk to owner", "merchant", "anita", "call", "help"]):
        return IntentOutput(intent="ESCALATE_TO_MERCHANT", complaint_text=raw)

    return IntentOutput(intent="UNKNOWN", complaint_text=raw)


async def extract_structured_intent(
    text: str,
    *,
    button_id: str | None = None,
    conv_state: dict | None = None,
    customer_ctx: dict | None = None,
    subscription_ctx: dict | None = None,
) -> tuple[IntentOutput, str]:
    """Extract IntentOutput using Gemini (Vertex AI / API key) when configured, or deterministic fallback."""
    settings = get_settings()
    ref = today_ist()
    conv_state = conv_state or {}

    # Interactive buttons, explicit JOIN <code>, and structured onboarding steps resolve deterministically
    if button_id or re.match(r"^\s*join\s+[a-z0-9_-]+\s*$", text.strip().lower()) or conv_state.get("onboarding_step"):
        return deterministic_extract_intent(text, button_id=button_id, conv_state=conv_state, reference_date=ref), settings.ai_mode

    client = _create_gemini_client()
    if settings.ai_mode != "gemini" or not client:
        return deterministic_extract_intent(text, button_id=button_id, conv_state=conv_state, reference_date=ref), "deterministic_fallback"

    try:
        upcoming_cal = ", ".join(
            f"{(ref + timedelta(days=i)).strftime('%A')}: {(ref + timedelta(days=i)).isoformat()}"
            for i in range(8)
        )
        next_mon = next_weekday(0, from_date=ref + timedelta(days=1), allow_same_day=True)
        next_sun = next_mon + timedelta(days=6)
        system_prompt = (
            "You are the NLU parser for Hisaab AI, an Indian WhatsApp tiffin subscription assistant. "
            f"Today in Asia/Kolkata is {ref.isoformat()} ({ref.strftime('%A')}). "
            f"Calendar reference: {upcoming_cal}. "
            f"Next week Monday-Sunday is {next_mon.isoformat()} to {next_sun.isoformat()}. "
            f"Customer context: {customer_ctx}. Active subscription: {subscription_ctx}. "
            f"Conversation state: {conv_state}. "
            "Rules:\n"
            "- Understand English, Hindi, and Hinglish.\n"
            "- If the customer says something like 'Friday ko do bhejna' without saying 'extra' or 'total', set intent='QUANTITY_CHANGE', quantity_mode='ambiguous', quantity_number=2, and resolve target_date_iso.\n"
            "- If the customer says 'ek extra' or 'two extra', set intent='QUANTITY_CHANGE', quantity_mode='extra'.\n"
            "- If the customer wants to skip a day ('Kal lunch mat bhejna', 'skip tomorrow'), set intent='SKIP_DELIVERY' and target_date_iso.\n"
            "- If the customer wants to pause ('Next week main bahar hu'), set intent='PAUSE_SUBSCRIPTION', target_date_iso and end_date_iso.\n"
            "- If the customer says they received fewer meals or nothing ('Sirf ek aaya hai', 'Aaj khana nahi mila'), set intent='REPORT_DELIVERY_ISSUE', quantity_mode='received', quantity_number (0 if not received, else received count), complaint_text=original message.\n"
            "- If the customer says 'already 500 diye the', set intent='PAYMENT_CLAIM' and claimed_amount_inr=500.\n"
            "- If the customer wants to pay in cash ('Cash mein payment karunga'), set intent='CASH_PAYMENT'.\n"
            "- For bill/balance/payment-history/account questions, pick GET_INVOICE, GET_BALANCE, GET_PAYMENT_HISTORY, or GET_ACCOUNT_INFO.\n"
            "- If conversation state has pending_clarification and user chooses total or extra, set intent='CLARIFICATION_CHOICE' and clarification_choice='total' or 'extra'.\n"
            "- If conversation state has pending_confirmation and user says yes/haan/ok, set intent='CONFIRM_ACTION'; if no/cancel, set intent='CANCEL_ACTION'.\n"
            "- Return valid JSON matching the schema."
        )
        resp = await asyncio.to_thread(
            client.models.generate_content,
            model=settings.gemini_model,
            contents=[system_prompt, f"Customer message: {text}"],
            config=types.GenerateContentConfig(
                response_mime_type="application/json",
                response_schema=IntentOutput,
                temperature=0.0,
            ),
        )
        parsed = IntentOutput.model_validate_json(resp.text)
        return parsed, "gemini"
    except Exception as exc:
        logger.warning("Gemini structured extraction failed, falling back to deterministic NLU: %s", exc)
        return deterministic_extract_intent(text, button_id=button_id, conv_state=conv_state, reference_date=ref), "deterministic_fallback"


async def answer_readonly_query_with_gemini(
    question: str,
    snapshot: dict,
    business_name: str,
) -> str | None:
    """Use Gemini to answer a customer's read-only data question strictly from their DB snapshot."""
    settings = get_settings()
    client = _create_gemini_client()
    if settings.ai_mode != "gemini" or not client:
        return None
    try:
        prompt = (
            f"You are the WhatsApp assistant for {business_name}. "
            "Answer the customer's question accurately and concisely using ONLY the verified database snapshot below. "
            "When asked about bills, balances, or payment history, always mention both any recorded payments and the customer's verified advance balance (advance_balance_inr) plus current outstanding balance (outstanding_inr). "
            "Never invent numbers, dates, or payment statuses. Respond in the same language (English or Hinglish) as the customer.\n\n"
            f"Customer Database Snapshot (Read-Only):\n{snapshot}\n\n"
            f"Customer Question: {question}"
        )
        resp = await asyncio.to_thread(
            client.models.generate_content,
            model=settings.gemini_model,
            contents=prompt,
            config=types.GenerateContentConfig(temperature=0.1),
        )
        text = (resp.text or "").strip()
        return text or None
    except Exception as exc:
        logger.warning("Gemini read-only QA failed, using deterministic response: %s", exc)
        return None
