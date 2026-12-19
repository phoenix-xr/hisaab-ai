from fastapi.testclient import TestClient

from app.main import app


def test_health_and_ai_mode():
    with TestClient(app) as client:
        resp = client.get("/health")
        assert resp.status_code == 200
        data = resp.json()
        assert data["status"] == "ok"
        assert data["ai_mode"] in ("gemini", "deterministic_fallback")
        assert data["timezone"] == "Asia/Kolkata"


def test_customer_onboarding_via_join_code():
    with TestClient(app) as client:
        client.post("/api/v1/demo/reset")
        phone = "+919999888877"

        r1 = client.post(
            "/api/v1/simulator/whatsapp",
            json={"merchant_id": "anita01", "phone": phone, "message": "JOIN ANITA01"},
        ).json()
        assert "Anita's Tiffins" in r1["reply_text"]

        r2 = client.post(
            "/api/v1/simulator/whatsapp",
            json={"merchant_id": "anita01", "phone": phone, "message": "Ankush Chauhan"},
        ).json()
        assert "address" in r2["reply_text"].lower()

        r3 = client.post(
            "/api/v1/simulator/whatsapp",
            json={"merchant_id": "anita01", "phone": phone, "message": "Sector 62, Noida"},
        ).json()
        assert "plan" in r3["reply_text"].lower()

        r4 = client.post(
            "/api/v1/simulator/whatsapp",
            json={"merchant_id": "anita01", "phone": phone, "message": "Monthly Lunch"},
        ).json()
        assert "start" in r4["reply_text"].lower()

        r5 = client.post(
            "/api/v1/simulator/whatsapp",
            json={"merchant_id": "anita01", "phone": phone, "message": "Monday"},
        ).json()
        assert "many meals" in r5["reply_text"].lower()

        r6 = client.post(
            "/api/v1/simulator/whatsapp",
            json={"merchant_id": "anita01", "phone": phone, "message": "2"},
        ).json()
        assert "payment mode" in r6["reply_text"].lower()

        r7 = client.post(
            "/api/v1/simulator/whatsapp",
            json={"merchant_id": "anita01", "phone": phone, "message": "UPI"},
        ).json()
        assert r7["awaiting_confirmation"] is True

        r8 = client.post(
            "/api/v1/simulator/whatsapp",
            json={"merchant_id": "anita01", "phone": phone, "message": "Yes"},
        ).json()
        assert r8["tool_executed"] == "create_subscription"

        overview = client.get("/api/v1/merchants/anita01/overview").json()
        assert overview["total_active_subscribers"] == 49


def test_hinglish_voice_note_and_payment_safeguards():
    with TestClient(app) as client:
        client.post("/api/v1/demo/reset")

        # Voice note simulation
        voice_resp = client.post(
            "/api/v1/simulator/whatsapp/voice",
            data={
                "merchant_id": "anita01",
                "phone": "demo_customer_01",
                "fallback_transcript": "Kal lunch mat bhejna",
            },
            files={"audio": ("note.ogg", b"fake-ogg-bytes", "audio/ogg")},
        )
        assert voice_resp.status_code == 200
        v_data = voice_resp.json()
        assert v_data["intent"] == "SKIP_DELIVERY"
        assert v_data["awaiting_confirmation"] is True

        # Cancel pending confirmation
        cancel_resp = client.post(
            "/api/v1/simulator/whatsapp",
            json={"merchant_id": "anita01", "phone": "demo_customer_01", "message": "Cancel"},
        ).json()
        assert "unchanged" in cancel_resp["reply_text"].lower()

        # Payment claim must NOT mark payment successful; must escalate to merchant
        claim_resp = client.post(
            "/api/v1/simulator/whatsapp",
            json={
                "merchant_id": "anita01",
                "phone": "demo_customer_01",
                "message": "Maine already 500 diye the",
            },
        ).json()
        assert claim_resp["tool_executed"] == "escalate_to_merchant"
        assert "cannot mark a payment as paid from text alone" in claim_resp["reply_text"].lower()


def test_cash_collection_and_reconciliation_excluded_from_paytm():
    with TestClient(app) as client:
        client.post("/api/v1/demo/reset")
        before = client.get("/api/v1/merchants/anita01/overview").json()

        # Customer asks to pay in cash
        cash_req = client.post(
            "/api/v1/simulator/whatsapp",
            json={
                "merchant_id": "anita01",
                "phone": "demo_customer_01",
                "message": "Cash mein payment karunga",
            },
        ).json()
        assert cash_req["tool_executed"] == "request_cash_collection"

        collections = client.get("/api/v1/merchants/anita01/cash-collections").json()
        riya_cc = [c for c in collections if c["customer_id"] == "cust_001" and c["status"] == "PENDING"][0]

        # Rider records cash collected
        rec = client.post(
            f"/api/v1/cash-collections/{riya_cc['id']}/record",
            json={
                "collected_amount_paise": riya_cc["expected_amount_paise"],
                "collector_name": "Ramesh Rider",
                "notes": "Collected cash at door",
            },
        )
        assert rec.status_code == 200
        assert rec.json()["status"] == "COLLECTED_BY_RIDER"

        mid = client.get("/api/v1/merchants/anita01/overview").json()
        # Paytm volume must NOT increase for cash payments!
        assert mid["paytm_collections_paise"] == before["paytm_collections_paise"]
        assert mid["cash_collections_paise"] == before["cash_collections_paise"] + riya_cc["expected_amount_paise"]
        assert mid["pending_cash_handovers_paise"] > before["pending_cash_handovers_paise"]

        # Merchant reconciles cash handover
        recon = client.post(
            f"/api/v1/cash-collections/{riya_cc['id']}/reconcile",
            json={"merchant_note": "Received cash from Ramesh"},
        )
        assert recon.status_code == 200
        assert recon.json()["status"] == "RECONCILED"


def test_whatsapp_webhook_verification_and_deduplication():
    with TestClient(app) as client:
        client.post("/api/v1/demo/reset")
        verify = client.get(
            "/webhooks/whatsapp",
            params={
                "hub.mode": "subscribe",
                "hub.verify_token": "hisaab_ai_verify_token",
                "hub.challenge": "CHALLENGE_123",
            },
        )
        assert verify.status_code == 200
        assert verify.text == "CHALLENGE_123"

        payload = {
            "entry": [
                {
                    "changes": [
                        {
                            "value": {
                                "messages": [
                                    {
                                        "id": "wamid.unique_test_001",
                                        "from": "demo_customer_01",
                                        "type": "text",
                                        "text": {"body": "Mera kitna paisa baaki hai?"},
                                    }
                                ]
                            }
                        }
                    ]
                }
            ]
        }
        r1 = client.post("/webhooks/whatsapp", json=payload).json()
        assert r1["processed"] == 1
        assert r1["ignored_duplicates"] == 0

        r2 = client.post("/webhooks/whatsapp", json=payload).json()
        assert r2["processed"] == 0
        assert r2["ignored_duplicates"] == 1


def test_pause_resume_and_paytm_edge_cases():
    with TestClient(app) as client:
        client.post("/api/v1/demo/reset")

        # Pause subscription in Hinglish
        p1 = client.post(
            "/api/v1/simulator/whatsapp",
            json={"merchant_id": "anita01", "phone": "demo_customer_01", "message": "Next week main bahar hu"},
        ).json()
        assert p1["intent"] == "PAUSE_SUBSCRIPTION"
        assert p1["awaiting_confirmation"] is True

        p2 = client.post(
            "/api/v1/simulator/whatsapp",
            json={"merchant_id": "anita01", "phone": "demo_customer_01", "message": "Yes"},
        ).json()
        assert p2["tool_executed"] == "pause_subscription"

        # Generate payment link for Riya's monthly invoice and test wrong invoice reference rejection + failed payment
        invs = client.get("/api/v1/merchants/anita01/invoices?customer_id=cust_001&scope=MONTHLY").json()
        inv = invs[0]
        link_resp = client.post(
            f"/api/v1/invoices/{inv['id']}/payment-link",
            json={"invoice_id": inv["id"], "channel": "PAYTM_UPI"},
        ).json()
        assert link_resp["ok"] is True

        bad_ref = client.post(
            "/api/v1/payments/paytm/webhook",
            json={
                "payment_reference": link_resp["payment_reference"],
                "invoice_number": "INV-WRONG-999",
                "transaction_id": "TXN-BAD-REF-1",
                "amount_paise": link_resp["amount_paise"],
                "status": "SUCCESS",
                "payment_channel": "PAYTM_UPI",
            },
        )
        assert bad_ref.status_code == 400
        assert bad_ref.json()["detail"]["code"] == "INVOICE_MISMATCH"

        failed = client.post(
            "/api/v1/payments/paytm/webhook",
            json={
                "payment_reference": link_resp["payment_reference"],
                "invoice_number": link_resp["invoice_number"],
                "transaction_id": "TXN-FAILED-1",
                "amount_paise": link_resp["amount_paise"],
                "status": "FAILED",
                "payment_channel": "PAYTM_UPI",
            },
        )
        assert failed.status_code == 200
        assert failed.json()["status"] == "FAILED"


def test_readonly_customer_data_queries():
    with TestClient(app) as client:
        client.post("/api/v1/demo/reset")

        bal = client.post(
            "/api/v1/simulator/whatsapp",
            json={
                "merchant_id": "anita01",
                "phone": "demo_customer_01",
                "message": "How much outstanding bill is remaining?",
            },
        ).json()
        assert bal["intent"] == "GET_BALANCE"
        assert bal["tool_executed"] == "get_outstanding_balance"
        assert "outstanding" in bal["reply_text"].lower()
        assert "₹" in bal["reply_text"]

        acc = client.post(
            "/api/v1/simulator/whatsapp",
            json={
                "merchant_id": "anita01",
                "phone": "demo_customer_01",
                "message": "What is my delivery address and advance balance?",
            },
        ).json()
        assert acc["intent"] == "GET_ACCOUNT_INFO"
        assert acc["tool_executed"] == "get_customer_readonly_snapshot"
        assert "Noida" in acc["reply_text"]
        assert "₹500" in acc["reply_text"]

        hist = client.post(
            "/api/v1/simulator/whatsapp",
            json={
                "merchant_id": "anita01",
                "phone": "demo_customer_01",
                "message": "Show my payment history",
            },
        ).json()
        assert hist["intent"] == "GET_PAYMENT_HISTORY"
        assert hist["tool_executed"] == "get_customer_payment_history"
        assert "₹500" in hist["reply_text"]

        # Merchant sends outbound message directly to subscriber
        outbound = client.post(
            "/api/v1/merchants/anita01/customers/cust_001/message",
            json={"message": "Hi Riya, your Friday lunch is packed!"},
        )
        assert outbound.status_code == 200
        assert outbound.json()["ok"] is True


def test_twilio_whatsapp_webhook_and_dedup(monkeypatch):
    sent_calls = []

    async def fake_send_twilio(*, customer_phone: str, text: str, buttons=None):
        sent_calls.append({"phone": customer_phone, "text": text, "buttons": buttons})
        return {"delivered_via": "mocked_twilio"}

    monkeypatch.setattr("app.api.whatsapp.send_live_twilio_message", fake_send_twilio)

    with TestClient(app) as client:
        client.post("/api/v1/demo/reset")

        resp = client.post(
            "/webhooks/twilio",
            data={
                "From": "whatsapp:+919876543210",
                "Body": "JOIN ANITA01",
                "MessageSid": "SM_TWILIO_TEST_001",
                "NumMedia": "0",
            },
        )
        assert resp.status_code == 200
        assert "<Response>" in resp.text
        assert len(sent_calls) == 1
        assert sent_calls[0]["phone"] == "+919876543210"
        assert "Anita's Tiffins" in sent_calls[0]["text"]

        # Duplicate MessageSid is ignored cleanly
        dup = client.post(
            "/webhooks/twilio",
            data={
                "From": "whatsapp:+919876543210",
                "Body": "JOIN ANITA01",
                "MessageSid": "SM_TWILIO_TEST_001",
                "NumMedia": "0",
            },
        )
        assert dup.status_code == 200
        assert len(sent_calls) == 1


def test_twilio_poller_processes_new_messages_and_ignores_sandbox_join(monkeypatch):
    import asyncio
    from app.services.twilio_poller import process_polled_twilio_messages

    sent_calls = []

    async def fake_send_twilio(*, customer_phone: str, text: str, buttons=None):
        sent_calls.append({"phone": customer_phone, "text": text})
        return {"delivered_via": "mocked_twilio"}

    monkeypatch.setattr("app.services.twilio_poller.send_live_twilio_message", fake_send_twilio)

    with TestClient(app) as client:
        client.post("/api/v1/demo/reset")
        seen: set[str] = set()
        sample_msgs = [
            {
                "sid": "SM_POLL_002",
                "direction": "inbound",
                "from": "whatsapp:+919811122233",
                "body": "JOIN ANITA01",
                "num_media": "0",
            },
            {
                "sid": "SM_POLL_001",
                "direction": "inbound",
                "from": "whatsapp:+919811122233",
                "body": "join happy-tiger",
                "num_media": "0",
            },
        ]
        count = asyncio.run(process_polled_twilio_messages(sample_msgs, seen))
        assert count == 1
        assert len(sent_calls) == 1
        assert "Anita's Tiffins" in sent_calls[0]["text"]

        # Running again with same SIDs does nothing
        count_again = asyncio.run(process_polled_twilio_messages(sample_msgs, seen))
        assert count_again == 0


def test_plan_reschedule_and_merchant_category_update():
    from datetime import date, timedelta

    with TestClient(app) as client:
        client.post("/api/v1/demo/reset")

        # Switch merchant category to tutor and back cleanly
        m_resp = client.patch("/api/v1/merchants/anita01", json={"category": "tutor"})
        assert m_resp.status_code == 200
        assert m_resp.json()["category"] == "tutor"

        plans = client.get("/api/v1/merchants/anita01/plans").json()
        plan_id = plans[0]["id"]
        ov = client.get("/api/v1/merchants/anita01/overview").json()
        fri = date.fromisoformat(ov["friday_date"])
        sat = fri + timedelta(days=1)
        mon = fri + timedelta(days=3)

        # Shift Saturday batch/schedule to Monday and notify subscribers
        resched = client.post(
            f"/api/v1/plans/{plan_id}/reschedule",
            json={
                "from_date": sat.isoformat(),
                "to_date": mon.isoformat(),
                "reason": "Moving Saturday session to Monday 5 PM",
                "notify_customers": True,
            },
        )
        assert resched.status_code == 200
        data = resched.json()
        assert data["shifted_count"] == 48
        assert data["notified_customers"] == 48

        sat_rows = client.get(f"/api/v1/merchants/anita01/deliveries?target_date={sat.isoformat()}").json()
        assert len(sat_rows) == 48
        assert all(r["status"] == "RESCHEDULED" and r["billable_quantity"] == 0 for r in sat_rows)
        assert all(r["rescheduled_to_date"] == mon.isoformat() for r in sat_rows)

        mon_rows = client.get(f"/api/v1/merchants/anita01/deliveries?target_date={mon.isoformat()}").json()
        assert len(mon_rows) == 48
        assert all(r["rescheduled_from_date"] == sat.isoformat() and r["billable_quantity"] >= 1 for r in mon_rows)

