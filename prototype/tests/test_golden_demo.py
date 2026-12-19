from fastapi.testclient import TestClient

from app.main import app


def test_golden_demo_flow_end_to_end():
    with TestClient(app) as client:
        # Reset demo state cleanly
        reset_resp = client.post("/api/v1/demo/reset")
        assert reset_resp.status_code == 200
        reset_data = reset_resp.json()
        assert reset_data["active_subscribers"] == 48
        assert reset_data["friday_prep_count"] == 48

        # 1. Merchant dashboard shows 48 lunches for Friday
        overview = client.get("/api/v1/merchants/anita01/overview").json()
        assert overview["total_active_subscribers"] == 48
        assert overview["friday_preparation_count"] == 48
        friday_date = overview["friday_date"]
        initial_paytm_total = overview["paytm_collections_paise"]

        # 2 & 3. Riya messages "Friday ko do bhejna" -> AI asks two total vs two extra
        step2 = client.post(
            "/api/v1/simulator/whatsapp",
            json={
                "merchant_id": "anita01",
                "phone": "demo_customer_01",
                "message": "Friday ko do bhejna",
            },
        )
        assert step2.status_code == 200
        s2 = step2.json()
        assert s2["needs_clarification"] is True
        assert "total" in s2["reply_text"].lower()
        assert "additional" in s2["reply_text"].lower()

        # 4. Riya selects "Two extra" -> AI asks confirmation for 3 lunches (₹300)
        step4a = client.post(
            "/api/v1/simulator/whatsapp",
            json={
                "merchant_id": "anita01",
                "phone": "demo_customer_01",
                "message": "Two extra",
            },
        )
        assert step4a.status_code == 200
        s4a = step4a.json()
        assert s4a["awaiting_confirmation"] is True
        assert "3" in s4a["reply_text"]
        assert "300" in s4a["reply_text"]

        # Riya confirms "Yes"
        step4b = client.post(
            "/api/v1/simulator/whatsapp",
            json={
                "merchant_id": "anita01",
                "phone": "demo_customer_01",
                "message": "Yes",
            },
        )
        assert step4b.status_code == 200
        s4b = step4b.json()
        assert s4b["tool_executed"] == "request_quantity_change"

        # 5. Merchant receives an approval request; Friday prep count is STILL 48 before approval
        overview_before_approve = client.get("/api/v1/merchants/anita01/overview").json()
        assert overview_before_approve["friday_preparation_count"] == 48

        approvals = client.get("/api/v1/merchants/anita01/approvals?status=PENDING").json()
        assert len(approvals) == 1
        req = approvals[0]
        assert req["customer_name"] == "Riya Sharma"
        assert req["original_quantity"] == 1
        assert req["requested_quantity"] == 3

        # 6. Merchant approves
        decide_resp = client.post(
            f"/api/v1/approvals/{req['id']}/decide",
            json={"approve": True, "merchant_note": "Packed 3 boxes for Friday"},
        )
        assert decide_resp.status_code == 200
        assert decide_resp.json()["status"] == "APPROVED"

        # 7. Friday preparation count changes from 48 to 50
        overview_after_approve = client.get("/api/v1/merchants/anita01/overview").json()
        assert overview_after_approve["friday_preparation_count"] == 50

        # Find Riya's Friday delivery
        deliveries = client.get(
            f"/api/v1/merchants/anita01/deliveries?target_date={friday_date}&customer_id=cust_001"
        ).json()
        assert len(deliveries) == 1
        friday_delivery = deliveries[0]
        assert friday_delivery["planned_quantity"] == 3

        # 8. Rider reports delivery of 3 lunches -> provisional Friday invoice ₹300
        rider_resp = client.post(
            f"/api/v1/deliveries/{friday_delivery['id']}/rider-report",
            json={"rider_name": "Ramesh Rider", "delivered_quantity": 3},
        )
        assert rider_resp.status_code == 200
        assert rider_resp.json()["status"] == "RIDER_REPORTED_DELIVERED"

        daily_invoices = client.get(
            "/api/v1/merchants/anita01/invoices?customer_id=cust_001&scope=DAILY"
        ).json()
        assert len(daily_invoices) == 1
        assert daily_invoices[0]["total_payable_paise"] == 30000

        # Check Riya's monthly invoice baseline before dispute/payment
        monthly_before = client.get(
            "/api/v1/merchants/anita01/invoices?customer_id=cust_001&scope=MONTHLY"
        ).json()[0]
        monthly_paid_before = monthly_before["paid_paise"]

        # 9. Riya reports receiving only one lunch via WhatsApp
        dispute_msg = client.post(
            "/api/v1/simulator/whatsapp",
            json={
                "merchant_id": "anita01",
                "phone": "demo_customer_01",
                "message": "Sirf ek aaya hai",
            },
        )
        assert dispute_msg.status_code == 200
        assert dispute_msg.json()["tool_executed"] == "create_dispute"

        # 10. Dispute appears on merchant dashboard
        disputes = client.get("/api/v1/merchants/anita01/disputes?status=OPEN").json()
        riya_disputes = [d for d in disputes if d["customer_id"] == "cust_001"]
        assert len(riya_disputes) == 1
        dispute = riya_disputes[0]
        assert dispute["ordered_quantity"] == 3
        assert dispute["rider_claimed_quantity"] == 3
        assert dispute["customer_claimed_quantity"] == 1
        assert dispute["disputed_amount_paise"] == 20000

        # 11. Merchant requests rider details
        rider_details_resp = client.post(
            f"/api/v1/disputes/{dispute['id']}/request-rider-details",
            json={
                "rider_response": "Left extra 2 boxes at guard desk by mistake.",
                "location_note": "Tower A Reception, Sector 18",
                "delivery_pin": "4821",
            },
        )
        assert rider_details_resp.status_code == 200
        assert rider_details_resp.json()["status"] == "AWAITING_RIDER_INFO"

        # 12. Merchant resolves by billing only one meal
        resolve_resp = client.post(
            f"/api/v1/disputes/{dispute['id']}/resolve",
            json={
                "action": "BILL_ONLY_RECEIVED_QUANTITY",
                "resolution_note": "Verified shortage; billing only 1 meal.",
            },
        )
        assert resolve_resp.status_code == 200
        resolved_data = resolve_resp.json()

        # 13 & 14. Invoice changes from provisional ₹300 to ₹100 + corrected payment link generated
        assert resolved_data["daily_invoice_total_paise"] == 10000
        assert resolved_data["daily_invoice_outstanding_paise"] == 10000
        link_info = resolved_data["payment_link"]
        assert link_info["ok"] is True
        assert link_info["amount_paise"] == 10000
        pay_ref = link_info["payment_reference"]
        inv_num = link_info["invoice_number"]

        # 15 & 16 & 17. Simulated payment is verified (GPay via Paytm link) + dashboard updates
        with client.websocket_connect("/ws/dashboard/anita01") as ws:
            webhook_resp = client.post(
                "/api/v1/payments/paytm/webhook",
                json={
                    "payment_reference": pay_ref,
                    "invoice_number": inv_num,
                    "transaction_id": "GPAY-TXN-GOLDEN-001",
                    "amount_paise": 10000,
                    "status": "SUCCESS",
                    "payment_channel": "GPAY_VIA_PAYTM",
                },
            )
            assert webhook_resp.status_code == 200
            wh_data = webhook_resp.json()
            assert wh_data["ok"] is True
            assert wh_data["duplicate"] is False
            assert wh_data["invoice_outstanding_paise"] == 0

            ws_msg = ws.receive_json()
            assert ws_msg["event"] == "payment_verified"
            assert ws_msg["data"]["invoice_outstanding_paise"] == 0

        # Check Friday invoice outstanding == 0
        daily_after = client.get(f"/api/v1/invoices/{resolved_data['daily_invoice_id']}").json()
        assert daily_after["outstanding_paise"] == 0
        assert daily_after["status"] == "PAID"

        # 18. Monthly bill reflects payment exactly once & duplicate webhook is ignored
        dup_resp = client.post(
            "/api/v1/payments/paytm/webhook",
            json={
                "payment_reference": pay_ref,
                "invoice_number": inv_num,
                "transaction_id": "GPAY-TXN-GOLDEN-001",
                "amount_paise": 10000,
                "status": "SUCCESS",
                "payment_channel": "GPAY_VIA_PAYTM",
            },
        )
        assert dup_resp.status_code == 200
        assert dup_resp.json()["duplicate"] is True

        monthly_after = client.get(
            "/api/v1/merchants/anita01/invoices?customer_id=cust_001&scope=MONTHLY"
        ).json()[0]
        assert monthly_after["paid_paise"] == monthly_paid_before + 10000

        overview_final = client.get("/api/v1/merchants/anita01/overview").json()
        assert overview_final["paytm_collections_paise"] == initial_paytm_total + 10000
