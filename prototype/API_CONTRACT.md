# Hisaab AI — Frontend API Contract

Base URL (local): `http://127.0.0.1:8000`
Default Demo Merchant ID: `anita01` (Join Code: `ANITA01`)
Default Demo Customer: Riya Sharma (`id`: `cust_001`, `phone`: `demo_customer_01`)
All currency values are integer **paise** (`10000` = ₹100).

---

## 1. Health & Demo Control

### `GET /health`
Returns server status and active AI mode (`"gemini"` or `"deterministic_fallback"`).
```json
{
  "status": "ok",
  "app_name": "Hisaab AI Backend",
  "ai_mode": "deterministic_fallback",
  "llm_model": "gemini-2.5-flash",
  "whatsapp_live_enabled": false,
  "payment_provider": "simulated_paytm",
  "timezone": "Asia/Kolkata",
  "current_time_ist": "2026-12-19T05:40:00+05:30"
}
```

### `POST /api/v1/demo/reset`
Resets database to clean Anita's Tiffins seed state (48 subscribers, Friday prep = 48).

---

## 2. Real-Time WebSockets

Connect your Next.js/React dashboard to:
- `ws://127.0.0.1:8000/ws/dashboard/anita01`

Message envelope:
```json
{
  "event": "order_change_decided | order_change_requested | rider_reported_delivered | dispute_opened | dispute_resolved | payment_verified | cash_collected | cash_reconciled | whatsapp_message_processed | demo_reset",
  "merchant_id": "anita01",
  "timestamp": "2026-12-19T05:42:10+05:30",
  "data": {}
}
```
Recommended frontend strategy: refetch `/overview` + active tab list whenever any WebSocket event arrives.

---

## 3. Merchant Dashboard Overview & Analytics

### `GET /api/v1/merchants/{merchant_id}/overview`
Response:
```json
{
  "merchant_id": "anita01",
  "business_name": "Anita's Tiffins",
  "total_active_subscribers": 48,
  "today_date": "2026-12-19",
  "today_preparation_count": 0,
  "tomorrow_date": "2026-12-20",
  "tomorrow_preparation_count": 0,
  "friday_date": "2026-12-25",
  "friday_preparation_count": 48,
  "today_revenue_paise": 0,
  "monthly_billed_paise": 1500000,
  "total_collected_paise": 180000,
  "outstanding_amount_paise": 1320000,
  "cash_collections_paise": 30000,
  "paytm_collections_paise": 150000,
  "pending_cash_handovers_paise": 30000,
  "pending_disputes": 1,
  "pending_approval_requests": 0
}
```

### `GET /api/v1/merchants/{merchant_id}/analytics`
Returns Paytm vs Cash payment mix percentages and collection totals.

---

## 4. WhatsApp Simulator (Text & Voice Notes)

### `POST /api/v1/simulator/whatsapp`
Request:
```json
{
  "merchant_id": "anita01",
  "phone": "demo_customer_01",
  "message": "Friday ko do bhejna",
  "message_type": "text",
  "button_id": null,
  "audio_transcript": null
}
```
Response:
```json
{
  "ok": true,
  "merchant_id": "anita01",
  "customer_id": "cust_001",
  "customer_phone": "demo_customer_01",
  "ai_mode": "deterministic_fallback",
  "intent": "QUANTITY_CHANGE",
  "reply_text": "You currently receive 1 lunch on Friday. Did you mean:\n1. 2 lunches in total\n2. 2 additional lunches",
  "reply_buttons": [
    { "id": "CLARIFY_TOTAL", "title": "2 total" },
    { "id": "CLARIFY_EXTRA", "title": "2 extra" }
  ],
  "tool_executed": null,
  "needs_clarification": true,
  "awaiting_confirmation": false,
  "state_snapshot": {}
}
```

### `POST /api/v1/simulator/whatsapp/voice`
`multipart/form-data`: `merchant_id`, `phone`, `fallback_transcript` (optional when Gemini key is active), `audio` (file).

---

## 5. Approvals, Deliveries & Disputes

- `GET /api/v1/merchants/{merchant_id}/approvals?status=PENDING`
- `POST /api/v1/approvals/{request_id}/decide` -> `{"approve": true, "merchant_note": "Approved"}`
- `GET /api/v1/merchants/{merchant_id}/deliveries?target_date=YYYY-MM-DD&customer_id=...`
- `PATCH /api/v1/deliveries/{delivery_id}/status` -> `{"status": "PACKED"}`
- `POST /api/v1/deliveries/{delivery_id}/rider-report` -> `{"rider_name": "Ramesh Rider", "delivered_quantity": 3}`
- `POST /api/v1/deliveries/{delivery_id}/customer-confirm` -> `{"outcome": "RECEIVED" | "NOT_RECEIVED" | "INCORRECT_QUANTITY", "received_quantity": 1}`
- `GET /api/v1/merchants/{merchant_id}/disputes?status=OPEN`
- `POST /api/v1/disputes/{dispute_id}/request-rider-details` -> `{"rider_response": "...", "location_note": "...", "delivery_pin": "4821"}`
- `POST /api/v1/disputes/{dispute_id}/resolve` -> `{"action": "BILL_ONLY_RECEIVED_QUANTITY", "resolution_note": "..."}`
  - Allowed actions: `SEND_REPLACEMENT`, `REMOVE_DISPUTED_CHARGE`, `BILL_ONLY_RECEIVED_QUANTITY`, `REQUEST_ADDITIONAL_INFO`, `ISSUE_CREDIT`, `REJECT_CLAIM`

---

## 6. Invoices, Simulated Paytm & Cash Reconciliation

- `GET /api/v1/merchants/{merchant_id}/invoices?customer_id=cust_001&scope=DAILY|MONTHLY`
- `GET /api/v1/invoices/{invoice_id}`
- `POST /api/v1/invoices/{invoice_id}/payment-link` -> `{"invoice_id": "...", "channel": "PAYTM_UPI"}`
- `GET /api/v1/merchants/{merchant_id}/payments`
- `POST /api/v1/payments/paytm/webhook`
  ```json
  {
    "payment_reference": "PYTM-INV-...",
    "invoice_number": "INV-...",
    "transaction_id": "GPAY-TXN-001",
    "amount_paise": 10000,
    "status": "SUCCESS",
    "payment_channel": "GPAY_VIA_PAYTM"
  }
  ```
- `GET /api/v1/merchants/{merchant_id}/cash-collections`
- `POST /api/v1/cash-collections/{collection_id}/record` -> `{"collected_amount_paise": 30000, "collector_name": "Ramesh Rider"}`
- `POST /api/v1/cash-collections/{collection_id}/reconcile` -> `{"merchant_note": "Verified"}`

---

## 7. Conversations, Customers, Plans & Audit Logs

- `GET /api/v1/merchants` / `POST /api/v1/merchants`
- `GET /api/v1/merchants/{merchant_id}/plans` / `POST /api/v1/merchants/{merchant_id}/plans`
- `GET /api/v1/merchants/{merchant_id}/customers` / `POST /api/v1/merchants/{merchant_id}/customers`
- `GET /api/v1/merchants/{merchant_id}/subscriptions`
- `GET /api/v1/merchants/{merchant_id}/conversations`
- `GET /api/v1/conversations/{conversation_id}/messages`
- `GET /api/v1/merchants/{merchant_id}/audit-logs`
