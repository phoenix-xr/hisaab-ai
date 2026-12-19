from datetime import date, timedelta
from typing import Any

from langgraph.graph import END, START, StateGraph
from sqlalchemy.orm import Session

from app.agent.llm import answer_readonly_query_with_gemini, extract_structured_intent, transcribe_voice_note
from app.agent.state import AgentGraphState
from app.agent.tools import (
    check_dispute_status_tool,
    confirm_delivery_tool,
    create_dispute_tool,
    create_subscription_tool,
    escalate_to_merchant_tool,
    generate_payment_link_tool,
    get_active_subscription,
    get_customer_details,
    get_customer_payment_history_tool,
    get_customer_readonly_snapshot,
    get_invoice_tool,
    get_outstanding_balance_tool,
    get_upcoming_deliveries,
    list_available_plans,
    pause_subscription_tool,
    request_cash_collection_tool,
    request_quantity_change,
    resume_subscription_tool,
    skip_delivery_tool,
)
from app.core.config import get_settings
from app.core.timezone import format_inr, now_ist, resolve_relative_date, today_ist
from app.core.ws import ws_manager
from app.models.db_models import Delivery, Merchant, Payment
from app.models.enums import DeliveryStatus, MessageChannel, MessageDirection, PaymentStatus
from app.services.orders import check_modification_cutoff, get_or_create_delivery_for_date
from app.services.whatsapp_client import get_or_create_conversation, persist_message


def build_hisaab_graph(db: Session):
    """Build the LangGraph StateGraph wired to the active DB session."""

    def load_context(state: AgentGraphState) -> dict[str, Any]:
        merchant_id = state["merchant_id"]
        phone = state["customer_phone"]

        merchant = (
            db.query(Merchant)
            .filter((Merchant.id == merchant_id) | (Merchant.join_code == merchant_id.upper()))
            .first()
        )
        if not merchant:
            return {"validation_error": f"Merchant '{merchant_id}' not found."}

        customer_ctx = get_customer_details(db, merchant_id=merchant.id, phone=phone)
        sub_ctx = (
            get_active_subscription(db, merchant_id=merchant.id, customer_id=customer_ctx["id"])
            if customer_ctx
            else None
        )
        conv = get_or_create_conversation(
            db,
            merchant_id=merchant.id,
            customer_phone=phone,
            customer_id=customer_ctx["id"] if customer_ctx else None,
            channel=state.get("channel", MessageChannel.SIMULATOR.value),
        )
        return {
            "merchant_id": merchant.id,
            "merchant_ctx": {
                "id": merchant.id,
                "join_code": merchant.join_code,
                "business_name": merchant.business_name,
                "owner_name": merchant.owner_name,
                "service_area": merchant.service_area,
            },
            "customer_ctx": customer_ctx,
            "subscription_ctx": sub_ctx,
            "conv_state": dict(conv.state_json or {}),
        }

    async def classify_and_extract(state: AgentGraphState) -> dict[str, Any]:
        if state.get("validation_error"):
            return {}
        parsed, mode = await extract_structured_intent(
            state["raw_message"],
            button_id=state.get("button_id"),
            conv_state=state.get("conv_state"),
            customer_ctx=state.get("customer_ctx"),
            subscription_ctx=state.get("subscription_ctx"),
        )
        return {
            "parsed": parsed.model_dump(),
            "intent": parsed.intent,
            "ai_mode": mode,
        }

    def validate_business_rules(state: AgentGraphState) -> dict[str, Any]:
        if state.get("validation_error"):
            return {}

        parsed = state["parsed"]
        intent = parsed["intent"]
        conv_state = dict(state.get("conv_state") or {})
        customer_ctx = state.get("customer_ctx")
        sub_ctx = state.get("subscription_ctx")
        merchant_ctx = state["merchant_ctx"]

        # Handle JOIN <CODE>
        if intent == "JOIN_MERCHANT":
            join_code = (parsed.get("join_code") or "").upper()
            target_merchant = db.query(Merchant).filter(Merchant.join_code == join_code).first()
            if not target_merchant:
                return {"validation_error": f"Sorry, I could not find a merchant with join code {join_code}."}
            plans = list_available_plans(db, merchant_id=target_merchant.id)
            plan_desc = (
                f"{plans[0]['name']} at {format_inr(plans[0]['price_paise'])} per {plans[0]['meal_slot']}"
                if plans
                else "tiffin subscription plans"
            )
            conv_state["onboarding_step"] = "name"
            conv_state["onboarding_data"] = {"merchant_id": target_merchant.id}
            return {
                "updated_conv_state": conv_state,
                "reply_text": (
                    f"Welcome to {target_merchant.business_name}! We offer {plan_desc} (Mon-Fri).\n"
                    "Would you like to subscribe? Please reply with your full name to begin."
                ),
            }

        # New customer onboarding state machine
        if not customer_ctx or not sub_ctx or conv_state.get("onboarding_step"):
            step = conv_state.get("onboarding_step")
            ob_data = dict(conv_state.get("onboarding_data") or {})
            plans = list_available_plans(db, merchant_id=merchant_ctx["id"])

            if intent == "CANCEL_ACTION":
                conv_state.pop("onboarding_step", None)
                conv_state.pop("onboarding_data", None)
                return {
                    "updated_conv_state": conv_state,
                    "reply_text": "No problem! Your subscription sign-up has been cancelled. Message JOIN anytime to start.",
                }

            if not step:
                if intent in ("ONBOARDING_INPUT", "GREETING", "UNKNOWN"):
                    plan_line = (
                        f"We offer {plans[0]['name']} at {format_inr(plans[0]['price_paise'])} per meal (Mon-Fri)."
                        if plans
                        else ""
                    )
                    conv_state["onboarding_step"] = "name"
                    conv_state["onboarding_data"] = {}
                    return {
                        "updated_conv_state": conv_state,
                        "reply_text": (
                            f"Welcome to {merchant_ctx['business_name']}! {plan_line}\n"
                            "Would you like to subscribe? Please share your full name."
                        ),
                    }
                return {
                    "validation_error": (
                        f"You don't have an active subscription with {merchant_ctx['business_name']} yet. "
                        f"Reply 'JOIN {merchant_ctx['join_code']}' or say 'Hi, mujhe lunch service start karni hai' to subscribe!"
                    )
                }

            user_input = state["raw_message"].strip()
            if step == "name":
                if user_input.lower() in {"yes", "haan", "ha", "ok"}:
                    return {
                        "updated_conv_state": conv_state,
                        "reply_text": "Great! Please tell me your full name.",
                    }
                ob_data["name"] = user_input
                conv_state["onboarding_step"] = "address"
                conv_state["onboarding_data"] = ob_data
                return {
                    "updated_conv_state": conv_state,
                    "reply_text": f"Thanks {user_input}! What is your delivery address in {merchant_ctx['service_area']}?",
                }

            if step == "address":
                ob_data["address"] = user_input
                conv_state["onboarding_step"] = "plan"
                conv_state["onboarding_data"] = ob_data
                options = "\n".join(
                    f"{i+1}. {p['name']} ({format_inr(p['price_paise'])}/{p['meal_slot']})"
                    for i, p in enumerate(plans)
                )
                return {
                    "updated_conv_state": conv_state,
                    "reply_text": f"Got it! Which plan would you like?\n{options}",
                }

            if step == "plan":
                chosen = plans[0]
                for i, p in enumerate(plans):
                    if str(i + 1) in user_input or p["name"].lower() in user_input.lower() or p["meal_slot"] in user_input.lower():
                        chosen = p
                        break
                ob_data["plan_id"] = chosen["id"]
                ob_data["plan_name"] = chosen["name"]
                ob_data["price_paise"] = chosen["price_paise"]
                conv_state["onboarding_step"] = "start_date"
                conv_state["onboarding_data"] = ob_data
                return {
                    "updated_conv_state": conv_state,
                    "reply_text": f"Selected {chosen['name']}. When should we start? (e.g., tomorrow, Monday, or YYYY-MM-DD)",
                }

            if step == "start_date":
                resolved = resolve_relative_date(user_input, today_ist())
                if not resolved:
                    try:
                        resolved = date.fromisoformat(user_input)
                    except ValueError:
                        resolved = today_ist() + timedelta(days=1)
                ob_data["start_date"] = resolved.isoformat()
                conv_state["onboarding_step"] = "quantity"
                conv_state["onboarding_data"] = ob_data
                return {
                    "updated_conv_state": conv_state,
                    "reply_text": "How many meals per day should we deliver by default? (e.g., 1 or 2)",
                }

            if step == "quantity":
                qty = 1
                for tok in user_input.split():
                    if tok.isdigit():
                        qty = max(1, int(tok))
                        break
                ob_data["default_quantity"] = qty
                conv_state["onboarding_step"] = "payment_mode"
                conv_state["onboarding_data"] = ob_data
                return {
                    "updated_conv_state": conv_state,
                    "reply_text": "Preferred payment mode: UPI (Paytm) or Cash?",
                }

            if step == "payment_mode":
                mode = "CASH" if "cash" in user_input.lower() else "UPI"
                ob_data["preferred_payment_mode"] = mode
                conv_state["onboarding_step"] = "confirm"
                conv_state["onboarding_data"] = ob_data
                summary = (
                    f"Please confirm your subscription with {merchant_ctx['business_name']}:\n"
                    f"- Name: {ob_data['name']}\n"
                    f"- Address: {ob_data['address']}\n"
                    f"- Plan: {ob_data['plan_name']} ({format_inr(ob_data['price_paise'])}/meal)\n"
                    f"- Quantity: {ob_data['default_quantity']} per day\n"
                    f"- Start Date: {ob_data['start_date']}\n"
                    f"- Payment: {mode}\n"
                    "Reply YES to confirm or NO to cancel."
                )
                return {
                    "awaiting_confirmation": True,
                    "updated_conv_state": conv_state,
                    "reply_text": summary,
                    "reply_buttons": [
                        {"id": "CONFIRM_YES", "title": "Yes, confirm"},
                        {"id": "CONFIRM_NO", "title": "Cancel"},
                    ],
                }

            if step == "confirm" and intent == "CONFIRM_ACTION":
                # Ready for tool execution in execute_or_prompt!
                return {"updated_conv_state": conv_state}

        # Existing customer validation
        if intent == "CLARIFICATION_CHOICE":
            pending = conv_state.get("pending_clarification")
            if not pending:
                return {"validation_error": "I don't have a pending quantity question. Please tell me the day and quantity you need."}
            choice = parsed.get("clarification_choice")
            current_qty = pending["current_qty"]
            requested_num = pending["requested_num"]
            final_qty = current_qty + requested_num if choice == "extra" else requested_num
            unit_price = sub_ctx["price_paise"]
            target_date_iso = pending["target_date_iso"]
            target_d = date.fromisoformat(target_date_iso)

            conv_state.pop("pending_clarification", None)
            conv_state["pending_confirmation"] = {
                "action": "QUANTITY_CHANGE",
                "target_date_iso": target_date_iso,
                "new_quantity": final_qty,
                "original_quantity": current_qty,
                "reason": f"Customer clarified {choice} ({requested_num})",
            }
            return {
                "awaiting_confirmation": True,
                "updated_conv_state": conv_state,
                "reply_text": (
                    f"Your {target_d.strftime('%A (%d %b)')} order will become {final_qty} lunches, "
                    f"costing {format_inr(final_qty * unit_price)}. Should I submit this change?"
                ),
                "reply_buttons": [
                    {"id": "CONFIRM_YES", "title": "Yes, submit"},
                    {"id": "CONFIRM_NO", "title": "Cancel"},
                ],
            }

        if intent == "QUANTITY_CHANGE":
            target_iso = parsed.get("target_date_iso") or today_ist().isoformat()
            target_d = date.fromisoformat(target_iso)
            from app.models.db_models import Subscription, SubscriptionPlan

            sub_obj = db.query(Subscription).filter(Subscription.id == sub_ctx["subscription_id"]).one()
            plan_obj = db.query(SubscriptionPlan).filter(SubscriptionPlan.id == sub_obj.plan_id).one()

            allowed, err = check_modification_cutoff(plan_obj, target_d)
            if not allowed:
                conv_state["pending_confirmation"] = {
                    "action": "ESCALATE",
                    "summary": f"Late modification request for {target_iso}: {state['raw_message']}",
                }
                return {
                    "awaiting_confirmation": True,
                    "updated_conv_state": conv_state,
                    "reply_text": f"{err} Should I forward this as a special request to {merchant_ctx['owner_name']}?",
                    "reply_buttons": [
                        {"id": "CONFIRM_YES", "title": "Yes, escalate"},
                        {"id": "CONFIRM_NO", "title": "Cancel"},
                    ],
                }

            if target_d.weekday() not in set(plan_obj.delivery_days or [0, 1, 2, 3, 4]):
                return {
                    "validation_error": (
                        f"{target_d.strftime('%A')} is not a scheduled delivery day under your "
                        f"{plan_obj.name} plan (Monday to Friday)."
                    )
                }

            delivery = get_or_create_delivery_for_date(db, subscription=sub_obj, plan=plan_obj, target_date=target_d)
            current_qty = delivery.planned_quantity
            req_num = parsed.get("quantity_number") or 1
            mode = parsed.get("quantity_mode") or "ambiguous"

            if mode == "ambiguous":
                conv_state["pending_clarification"] = {
                    "target_date_iso": target_iso,
                    "current_qty": current_qty,
                    "requested_num": req_num,
                }
                return {
                    "needs_clarification": True,
                    "updated_conv_state": conv_state,
                    "reply_text": (
                        f"You currently receive {current_qty} lunch on {target_d.strftime('%A')}. Did you mean:\n"
                        f"1. {req_num} lunches in total\n"
                        f"2. {req_num} additional lunches"
                    ),
                    "reply_buttons": [
                        {"id": "CLARIFY_TOTAL", "title": f"{req_num} total"},
                        {"id": "CLARIFY_EXTRA", "title": f"{req_num} extra"},
                    ],
                }

            final_qty = current_qty + req_num if mode == "extra" else req_num
            conv_state["pending_confirmation"] = {
                "action": "QUANTITY_CHANGE",
                "target_date_iso": target_iso,
                "new_quantity": final_qty,
                "original_quantity": current_qty,
                "reason": state["raw_message"],
            }
            return {
                "awaiting_confirmation": True,
                "updated_conv_state": conv_state,
                "reply_text": (
                    f"Your {target_d.strftime('%A (%d %b)')} order will become {final_qty} lunches, "
                    f"costing {format_inr(final_qty * plan_obj.price_paise)}. Should I submit this change?"
                ),
                "reply_buttons": [
                    {"id": "CONFIRM_YES", "title": "Yes, submit"},
                    {"id": "CONFIRM_NO", "title": "Cancel"},
                ],
            }

        if intent == "SKIP_DELIVERY":
            target_iso = parsed.get("target_date_iso") or (today_ist() + timedelta(days=1)).isoformat()
            target_d = date.fromisoformat(target_iso)
            from app.models.db_models import SubscriptionPlan

            plan_obj = db.query(SubscriptionPlan).filter(SubscriptionPlan.id == sub_ctx["plan_id"]).one()
            allowed, err = check_modification_cutoff(plan_obj, target_d)
            if not allowed:
                return {"validation_error": err}
            conv_state["pending_confirmation"] = {
                "action": "SKIP",
                "target_date_iso": target_iso,
                "reason": state["raw_message"],
            }
            return {
                "awaiting_confirmation": True,
                "updated_conv_state": conv_state,
                "reply_text": f"Got it! Should I submit a skip request for {target_d.strftime('%A (%d %b)')} lunch (₹0)?",
                "reply_buttons": [
                    {"id": "CONFIRM_YES", "title": "Yes, skip"},
                    {"id": "CONFIRM_NO", "title": "Cancel"},
                ],
            }

        if intent == "PAUSE_SUBSCRIPTION":
            start_iso = parsed.get("target_date_iso") or (today_ist() + timedelta(days=1)).isoformat()
            end_iso = parsed.get("end_date_iso")
            conv_state["pending_confirmation"] = {
                "action": "PAUSE",
                "target_date_iso": start_iso,
                "end_date_iso": end_iso,
                "reason": state["raw_message"],
            }
            until_txt = f" to {end_iso}" if end_iso else ""
            return {
                "awaiting_confirmation": True,
                "updated_conv_state": conv_state,
                "reply_text": f"Should I submit a request to pause your subscription from {start_iso}{until_txt}?",
                "reply_buttons": [
                    {"id": "CONFIRM_YES", "title": "Yes, pause"},
                    {"id": "CONFIRM_NO", "title": "Cancel"},
                ],
            }

        if intent == "RESUME_SUBSCRIPTION":
            resume_iso = parsed.get("target_date_iso") or today_ist().isoformat()
            conv_state["pending_confirmation"] = {
                "action": "RESUME",
                "target_date_iso": resume_iso,
                "reason": state["raw_message"],
            }
            return {
                "awaiting_confirmation": True,
                "updated_conv_state": conv_state,
                "reply_text": f"Should I submit a request to resume your {sub_ctx['plan_name']} from {resume_iso}?",
                "reply_buttons": [
                    {"id": "CONFIRM_YES", "title": "Yes, resume"},
                    {"id": "CONFIRM_NO", "title": "Cancel"},
                ],
            }

        if intent == "CANCEL_ACTION":
            conv_state.pop("pending_confirmation", None)
            conv_state.pop("pending_clarification", None)
            conv_state.pop("pending_dispute_delivery_id", None)
            return {
                "updated_conv_state": conv_state,
                "reply_text": "Okay, cancelled! Your existing schedule remains unchanged.",
            }

        return {"updated_conv_state": conv_state}

    async def execute_or_prompt(state: AgentGraphState) -> dict[str, Any]:
        if state.get("validation_error"):
            return {"reply_text": state["validation_error"]}
        if state.get("reply_text"):
            return {}

        parsed = state["parsed"]
        intent = parsed["intent"]
        conv_state = dict(state.get("updated_conv_state") or state.get("conv_state") or {})
        customer_ctx = state.get("customer_ctx")
        sub_ctx = state.get("subscription_ctx")
        merchant_ctx = state["merchant_ctx"]
        merchant_id = merchant_ctx["id"]

        # 1. Confirm onboarding completion
        if conv_state.get("onboarding_step") == "confirm" and intent == "CONFIRM_ACTION":
            ob = conv_state.get("onboarding_data") or {}
            res = create_subscription_tool(
                db,
                merchant_id=merchant_id,
                customer_phone=state["customer_phone"],
                name=ob["name"],
                address=ob["address"],
                plan_id=ob["plan_id"],
                start_date=date.fromisoformat(ob["start_date"]),
                default_quantity=ob["default_quantity"],
                preferred_payment_mode=ob["preferred_payment_mode"],
            )
            conv_state.pop("onboarding_step", None)
            conv_state.pop("onboarding_data", None)
            return {
                "tool_executed": "create_subscription",
                "tool_result": res,
                "updated_conv_state": conv_state,
                "dashboard_event": {"type": "subscription_created", "payload": res},
                "reply_text": (
                    f"Subscription confirmed! Welcome aboard, {ob['name']}. "
                    f"Your {res['plan_name']} ({res['default_quantity']} meal/day) starts on {res['start_date']}."
                ),
            }

        # 2. Confirm pending order modification / pause / resume / escalation
        if intent == "CONFIRM_ACTION" and conv_state.get("pending_confirmation"):
            pending = conv_state.pop("pending_confirmation")
            act = pending["action"]

            if act == "QUANTITY_CHANGE":
                res = request_quantity_change(
                    db,
                    merchant_id=merchant_id,
                    customer_id=customer_ctx["id"],
                    subscription_id=sub_ctx["subscription_id"],
                    target_date=date.fromisoformat(pending["target_date_iso"]),
                    new_quantity=pending["new_quantity"],
                    reason=pending.get("reason", "Confirmed via WhatsApp"),
                )
                if not res.get("ok"):
                    return {"updated_conv_state": conv_state, "reply_text": res.get("error", "Could not submit request.")}
                return {
                    "tool_executed": "request_quantity_change",
                    "tool_result": res,
                    "updated_conv_state": conv_state,
                    "dashboard_event": {"type": "order_change_requested", "payload": res},
                    "reply_text": (
                        f"Submitted for approval! Your request for {res['requested_quantity']} lunches on "
                        f"{res['target_date']} ({format_inr(res['estimated_cost_paise'])}) has been sent to {merchant_ctx['owner_name']}. "
                        "I'll update you once approved."
                    ),
                }

            if act == "SKIP":
                res = skip_delivery_tool(
                    db,
                    merchant_id=merchant_id,
                    subscription_id=sub_ctx["subscription_id"],
                    target_date=date.fromisoformat(pending["target_date_iso"]),
                    reason=pending.get("reason", "Confirmed skip via WhatsApp"),
                )
                return {
                    "tool_executed": "skip_delivery",
                    "tool_result": res,
                    "updated_conv_state": conv_state,
                    "dashboard_event": {"type": "order_change_requested", "payload": res},
                    "reply_text": (
                        f"Skip request for {res['target_date']} sent to {merchant_ctx['owner_name']} for approval."
                        if res.get("ok")
                        else res.get("error", "Could not skip.")
                    ),
                }

            if act == "PAUSE":
                res = pause_subscription_tool(
                    db,
                    merchant_id=merchant_id,
                    subscription_id=sub_ctx["subscription_id"],
                    start_date=date.fromisoformat(pending["target_date_iso"]),
                    end_date=date.fromisoformat(pending["end_date_iso"]) if pending.get("end_date_iso") else None,
                    reason=pending.get("reason", "Pause via WhatsApp"),
                )
                return {
                    "tool_executed": "pause_subscription",
                    "tool_result": res,
                    "updated_conv_state": conv_state,
                    "dashboard_event": {"type": "order_change_requested", "payload": res},
                    "reply_text": f"Pause request from {res['start_date']} sent to {merchant_ctx['owner_name']} for approval.",
                }

            if act == "RESUME":
                res = resume_subscription_tool(
                    db,
                    merchant_id=merchant_id,
                    subscription_id=sub_ctx["subscription_id"],
                    resume_date=date.fromisoformat(pending["target_date_iso"]),
                    reason=pending.get("reason", "Resume via WhatsApp"),
                )
                return {
                    "tool_executed": "resume_subscription",
                    "tool_result": res,
                    "updated_conv_state": conv_state,
                    "dashboard_event": {"type": "order_change_requested", "payload": res},
                    "reply_text": f"Resume request from {res['resume_date']} sent to {merchant_ctx['owner_name']} for approval.",
                }

            if act == "ESCALATE":
                res = escalate_to_merchant_tool(
                    db,
                    merchant_id=merchant_id,
                    customer_id=customer_ctx["id"],
                    subscription_id=sub_ctx["subscription_id"] if sub_ctx else None,
                    summary_text=pending["summary"],
                )
                return {
                    "tool_executed": "escalate_to_merchant",
                    "tool_result": res,
                    "updated_conv_state": conv_state,
                    "dashboard_event": {"type": "merchant_escalation", "payload": res},
                    "reply_text": f"I've escalated your request to {merchant_ctx['owner_name']}. They will review it on the dashboard shortly.",
                }

        # 3. Delivery confirmation / issue reporting
        if intent == "CONFIRM_DELIVERY":
            ob = parsed.get("onboarding_data") or {}
            delivery_id = ob.get("delivery_id")
            if not delivery_id:
                latest = (
                    db.query(Delivery)
                    .filter(
                        Delivery.merchant_id == merchant_id,
                        Delivery.customer_id == customer_ctx["id"],
                        Delivery.status == DeliveryStatus.RIDER_REPORTED_DELIVERED.value,
                    )
                    .order_by(Delivery.delivery_date.desc())
                    .first()
                )
                delivery_id = latest.id if latest else None
            if not delivery_id:
                return {"reply_text": "No pending delivery awaiting confirmation right now."}

            res = await confirm_delivery_tool(
                db,
                merchant_id=merchant_id,
                delivery_id=delivery_id,
                outcome="RECEIVED",
            )
            return {
                "tool_executed": "confirm_delivery",
                "tool_result": res,
                "dashboard_event": {"type": "delivery_confirmed", "payload": res},
                "reply_text": f"Thanks {customer_ctx['name']}! Delivery confirmed and invoice updated.",
            }

        if intent == "REPORT_DELIVERY_ISSUE":
            ob = parsed.get("onboarding_data") or {}
            delivery_id = ob.get("delivery_id")
            outcome = ob.get("outcome")
            if outcome == "INCORRECT_QUANTITY" and parsed.get("quantity_number") is None and delivery_id:
                conv_state["pending_dispute_delivery_id"] = delivery_id
                return {
                    "needs_clarification": True,
                    "updated_conv_state": conv_state,
                    "reply_text": "Sorry about the shortage! How many lunch boxes did you actually receive?",
                }

            conv_state.pop("pending_dispute_delivery_id", None)
            received_qty = parsed.get("quantity_number")
            if received_qty is None:
                received_qty = 0 if outcome == "NOT_RECEIVED" else 1
            complaint = parsed.get("complaint_text") or state["raw_message"]

            if delivery_id:
                res = await confirm_delivery_tool(
                    db,
                    merchant_id=merchant_id,
                    delivery_id=delivery_id,
                    outcome=outcome or "INCORRECT_QUANTITY",
                    received_quantity=received_qty,
                    complaint=complaint,
                )
            else:
                target_d = date.fromisoformat(parsed["target_date_iso"]) if parsed.get("target_date_iso") else None
                res = await create_dispute_tool(
                    db,
                    merchant_id=merchant_id,
                    customer_id=customer_ctx["id"],
                    target_date=target_d,
                    received_quantity=received_qty,
                    complaint=complaint,
                )

            if not res.get("ok", True):
                return {"updated_conv_state": conv_state, "reply_text": res.get("error", "Could not open dispute.")}

            return {
                "tool_executed": "create_dispute",
                "tool_result": res,
                "updated_conv_state": conv_state,
                "dashboard_event": {"type": "dispute_opened", "payload": res},
                "reply_text": (
                    f"Sorry about that, {customer_ctx['name']}. I've opened a dispute ticket and placed "
                    "the disputed charge on hold while the merchant checks with the rider."
                ),
            }

        if intent == "CHECK_DISPUTE_STATUS":
            res = check_dispute_status_tool(db, merchant_id=merchant_id, customer_id=customer_ctx["id"])
            if not res.get("found"):
                return {"tool_executed": "check_dispute_status", "reply_text": "You have no open or past disputes."}
            return {
                "tool_executed": "check_dispute_status",
                "tool_result": res,
                "reply_text": (
                    f"Dispute status: {res['status']}. "
                    f"Resolution: {res.get('resolution_action') or 'Pending merchant review'}."
                ),
            }

        # 4. Billing, balance, read-only account queries, payment claims, links, cash
        if intent in ("GET_INVOICE", "GET_BALANCE"):
            snapshot = get_customer_readonly_snapshot(db, merchant_id=merchant_id, customer_id=customer_ctx["id"])
            summary = snapshot["monthly_invoice"]
            stats = snapshot["month_delivery_stats"]
            gemini_reply = await answer_readonly_query_with_gemini(
                state["raw_message"], snapshot, merchant_ctx["business_name"]
            )
            default_reply = (
                f"Here is your {summary['billing_period']} statement ({summary['invoice_number']}):\n"
                f"- Billable meals this month: {stats['billable_meals']} ({summary['subtotal_inr']})\n"
                f"- Verified advance applied: {summary['advance_applied_inr']}\n"
                f"- Disputed hold: {summary['disputed_hold_inr']}\n"
                f"- Paid so far: {summary['paid_inr']}\n"
                f"- Outstanding balance: {summary['outstanding_inr']}\n"
                "Reply 'Paytm link' to pay online or 'Cash' to pay in cash."
            )
            return {
                "tool_executed": "get_invoice" if intent == "GET_INVOICE" else "get_outstanding_balance",
                "tool_result": summary,
                "reply_text": gemini_reply or default_reply,
            }

        if intent == "GET_PAYMENT_HISTORY":
            payments = get_customer_payment_history_tool(db, merchant_id=merchant_id, customer_id=customer_ctx["id"])
            snapshot = get_customer_readonly_snapshot(db, merchant_id=merchant_id, customer_id=customer_ctx["id"])
            gemini_reply = await answer_readonly_query_with_gemini(
                state["raw_message"], snapshot, merchant_ctx["business_name"]
            )
            if payments:
                lines = "\n".join(
                    f"- {p['date']}: {p['amount_inr']} via {p['channel'].replace('_', ' ')} ({p['status']})"
                    for p in payments[:5]
                )
                default_reply = (
                    f"Your recent payments:\n{lines}\n"
                    f"Verified advance balance: {snapshot['customer']['advance_balance_inr']}. "
                    f"Current outstanding: {snapshot['monthly_invoice']['outstanding_inr']}."
                )
            else:
                default_reply = (
                    f"No payments recorded yet. Verified advance balance: {snapshot['customer']['advance_balance_inr']}. "
                    f"Current outstanding: {snapshot['monthly_invoice']['outstanding_inr']}."
                )
            return {
                "tool_executed": "get_customer_payment_history",
                "tool_result": {"payments": payments},
                "reply_text": gemini_reply or default_reply,
            }

        if intent == "GET_ACCOUNT_INFO":
            snapshot = get_customer_readonly_snapshot(db, merchant_id=merchant_id, customer_id=customer_ctx["id"])
            gemini_reply = await answer_readonly_query_with_gemini(
                state["raw_message"], snapshot, merchant_ctx["business_name"]
            )
            cust_info = snapshot["customer"]
            sub_info = snapshot["subscription"] or {}
            stats = snapshot["month_delivery_stats"]
            default_reply = (
                f"Account summary for {cust_info['name']}:\n"
                f"- Plan: {sub_info.get('plan_name', 'Active Plan')} ({sub_info.get('default_quantity', 1)} meal/day, cutoff {sub_info.get('modification_cutoff_time', '09:00')} IST)\n"
                f"- Delivery address: {cust_info['address']}\n"
                f"- This month: {stats['billable_meals']} billable meals, {stats['skipped_days']} skipped\n"
                f"- Verified advance: {cust_info['advance_balance_inr']} · Outstanding: {snapshot['monthly_invoice']['outstanding_inr']}"
            )
            return {
                "tool_executed": "get_customer_readonly_snapshot",
                "tool_result": snapshot,
                "reply_text": gemini_reply or default_reply,
            }

        if intent == "PAYMENT_CLAIM":
            claimed_inr = parsed.get("claimed_amount_inr")
            verified_payments = (
                db.query(Payment)
                .filter(
                    Payment.merchant_id == merchant_id,
                    Payment.customer_id == customer_ctx["id"],
                    Payment.status == PaymentStatus.SUCCESS.value,
                )
                .all()
            )
            verified_total = sum(p.amount_paise for p in verified_payments)
            adv = customer_ctx.get("advance_balance_paise", 0)
            esc = escalate_to_merchant_tool(
                db,
                merchant_id=merchant_id,
                customer_id=customer_ctx["id"],
                subscription_id=sub_ctx["subscription_id"] if sub_ctx else None,
                summary_text=f"Customer claims prior payment of ₹{claimed_inr or '?'}: {state['raw_message']}",
            )
            return {
                "tool_executed": "escalate_to_merchant",
                "tool_result": esc,
                "dashboard_event": {"type": "merchant_escalation", "payload": esc},
                "reply_text": (
                    f"I cannot mark a payment as paid from text alone. Right now, your verified records show "
                    f"{format_inr(adv)} advance and {format_inr(verified_total)} verified payments. "
                    f"I've flagged your ₹{claimed_inr or ''} claim for {merchant_ctx['owner_name']} to verify."
                ),
            }

        if intent == "CASH_PAYMENT":
            res = request_cash_collection_tool(db, merchant_id=merchant_id, customer_id=customer_ctx["id"])
            if not res.get("ok"):
                return {"tool_executed": "request_cash_collection", "reply_text": res.get("error")}
            return {
                "tool_executed": "request_cash_collection",
                "tool_result": res,
                "dashboard_event": {"type": "cash_collection_requested", "payload": res},
                "reply_text": (
                    f"Cash collection scheduled for {format_inr(res['expected_amount_paise'])} "
                    f"({res['invoice_number']}). {res['collector_name']} will collect and record it."
                ),
            }

        if intent == "PAYMENT_LINK":
            res = generate_payment_link_tool(db, merchant_id=merchant_id, customer_id=customer_ctx["id"])
            if not res.get("ok"):
                return {"tool_executed": "generate_payment_link", "reply_text": res.get("reason", "No balance due.")}
            return {
                "tool_executed": "generate_payment_link",
                "tool_result": res,
                "dashboard_event": {"type": "payment_link_generated", "payload": res},
                "reply_text": (
                    f"Here is your Paytm payment link for {format_inr(res['amount_paise'])} "
                    f"(Ref: {res['payment_reference']}):\n{res['payment_link']}\n"
                    "You can pay using Paytm or Google Pay via this link."
                ),
            }

        if intent == "GET_UPCOMING_DELIVERIES":
            rows = get_upcoming_deliveries(db, merchant_id=merchant_id, customer_id=customer_ctx["id"], limit=5)
            lines = "\n".join(f"- {r['day']} ({r['date']}): {r['planned_quantity']} {r['meal_slot']} [{r['status']}]" for r in rows)
            return {
                "tool_executed": "get_upcoming_deliveries",
                "tool_result": {"deliveries": rows},
                "reply_text": f"Your upcoming schedule:\n{lines}" if lines else "No upcoming deliveries scheduled.",
            }

        if intent == "ESCALATE_TO_MERCHANT":
            res = escalate_to_merchant_tool(
                db,
                merchant_id=merchant_id,
                customer_id=customer_ctx["id"],
                subscription_id=sub_ctx["subscription_id"] if sub_ctx else None,
                summary_text=state["raw_message"],
            )
            return {
                "tool_executed": "escalate_to_merchant",
                "tool_result": res,
                "dashboard_event": {"type": "merchant_escalation", "payload": res},
                "reply_text": f"I've forwarded your message to {merchant_ctx['owner_name']} at {merchant_ctx['business_name']}.",
            }

        if intent == "GREETING":
            return {
                "reply_text": (
                    f"Namaste {customer_ctx['name']}! Welcome to {merchant_ctx['business_name']}. "
                    "You can ask me to change quantities, skip/pause meals, check your bill, or report a delivery issue."
                )
            }

        if customer_ctx:
            snapshot = get_customer_readonly_snapshot(db, merchant_id=merchant_id, customer_id=customer_ctx["id"])
            gemini_reply = await answer_readonly_query_with_gemini(
                state["raw_message"], snapshot, merchant_ctx["business_name"]
            )
            if gemini_reply:
                return {
                    "tool_executed": "get_customer_readonly_snapshot",
                    "tool_result": snapshot,
                    "reply_text": gemini_reply,
                }

        return {
            "reply_text": (
                "I didn't quite catch that. You can try:\n"
                "- 'Friday ko do bhejna' (change quantity)\n"
                "- 'Kal lunch mat bhejna' (skip)\n"
                "- 'Is mahine ka bill bhejo' (invoice)\n"
                "- 'Sirf ek aaya hai' (report missing meal)"
            )
        }

    graph = StateGraph(AgentGraphState)
    graph.add_node("load_context", load_context)
    graph.add_node("classify_and_extract", classify_and_extract)
    graph.add_node("validate_business_rules", validate_business_rules)
    graph.add_node("execute_or_prompt", execute_or_prompt)

    graph.add_edge(START, "load_context")
    graph.add_edge("load_context", "classify_and_extract")
    graph.add_edge("classify_and_extract", "validate_business_rules")
    graph.add_edge("validate_business_rules", "execute_or_prompt")
    graph.add_edge("execute_or_prompt", END)

    return graph.compile()


async def process_incoming_customer_message(
    db: Session,
    *,
    merchant_id: str,
    phone: str,
    message: str,
    channel: str = MessageChannel.SIMULATOR.value,
    message_type: str = "text",
    button_id: str | None = None,
    external_message_id: str | None = None,
    audio_bytes: bytes | None = None,
    audio_mime_type: str = "audio/ogg",
    audio_transcript: str | None = None,
) -> dict[str, Any]:
    """Execute the full LangGraph pipeline and persist inbound/outbound messages & state."""
    effective_text = message
    voice_metadata: dict[str, Any] = {}

    if message_type == "audio":
        if audio_transcript:
            effective_text = audio_transcript
            voice_metadata["voice_transcript_source"] = "provided_transcript"
        elif audio_bytes:
            transcribed = await transcribe_voice_note(audio_bytes, audio_mime_type)
            if transcribed:
                effective_text = transcribed
                voice_metadata["voice_transcript_source"] = "gemini_audio"
            else:
                voice_metadata["voice_transcript_source"] = "fallback_text"

    # Resolve merchant first so conversation persistence uses canonical merchant.id
    merchant = (
        db.query(Merchant)
        .filter((Merchant.id == merchant_id) | (Merchant.join_code == merchant_id.upper()))
        .first()
    )
    resolved_merchant_id = merchant.id if merchant else merchant_id

    conv = get_or_create_conversation(
        db,
        merchant_id=resolved_merchant_id,
        customer_phone=phone,
        channel=channel,
    )
    persist_message(
        db,
        merchant_id=resolved_merchant_id,
        conversation_id=conv.id,
        direction=MessageDirection.INBOUND.value,
        channel=channel,
        message_type=message_type,
        content=effective_text,
        external_message_id=external_message_id,
        metadata={"button_id": button_id, **voice_metadata},
    )

    compiled = build_hisaab_graph(db)
    result = await compiled.ainvoke(
        {
            "merchant_id": resolved_merchant_id,
            "customer_phone": phone,
            "channel": channel,
            "raw_message": effective_text,
            "message_type": message_type,
            "button_id": button_id,
            "ai_mode": get_settings().ai_mode,
        }
    )

    updated_state = result.get("updated_conv_state")
    if updated_state is not None:
        conv.state_json = updated_state
    customer_ctx = result.get("customer_ctx")
    if customer_ctx:
        conv.customer_id = customer_ctx["id"]
    conv.last_message_at = now_ist()

    reply_text = result.get("reply_text") or "How can I help you today?"
    reply_buttons = result.get("reply_buttons") or []

    persist_message(
        db,
        merchant_id=resolved_merchant_id,
        conversation_id=conv.id,
        direction=MessageDirection.OUTBOUND.value,
        channel=channel,
        message_type="interactive" if reply_buttons else "text",
        content=reply_text,
        metadata={
            "buttons": reply_buttons,
            "intent": result.get("intent"),
            "tool_executed": result.get("tool_executed"),
        },
    )
    db.commit()

    dashboard_event = result.get("dashboard_event")
    if dashboard_event:
        await ws_manager.broadcast(
            dashboard_event["type"],
            resolved_merchant_id,
            dashboard_event.get("payload", {}),
        )
    await ws_manager.broadcast(
        "whatsapp_message_processed",
        resolved_merchant_id,
        {
            "customer_phone": phone,
            "intent": result.get("intent"),
            "tool_executed": result.get("tool_executed"),
        },
    )

    return {
        "ok": True,
        "merchant_id": resolved_merchant_id,
        "customer_id": customer_ctx["id"] if customer_ctx else None,
        "customer_phone": phone,
        "ai_mode": result.get("ai_mode", get_settings().ai_mode),
        "intent": result.get("intent", "UNKNOWN"),
        "reply_text": reply_text,
        "reply_buttons": reply_buttons,
        "tool_executed": result.get("tool_executed"),
        "needs_clarification": bool(result.get("needs_clarification", False)),
        "awaiting_confirmation": bool(result.get("awaiting_confirmation", False)),
        "state_snapshot": conv.state_json or {},
    }
