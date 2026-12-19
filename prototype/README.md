# Paytm Hisaab AI — Backend Prototype

Team XO (**Ansh Mittal** & **Ankush Chauhan**) — Paytm Build for India AI Hackathon (Theme 1: Payments — *Win the merchant's payment mix*).

Hisaab AI turns WhatsApp conversations (text & voice notes in English, Hindi, and Hinglish) into validated subscription operations, kitchen prep counts, dispute resolution workflows, deterministic billing, and Paytm/Cash payment reconciliation for Indian tiffin services.

## Architecture

- **FastAPI** modular backend with Swagger docs (`/docs`) and WebSockets (`/ws/dashboard/{merchant_id}`)
- **SQLAlchemy 2.0 + SQLite** (PostgreSQL-compatible schema, all monetary amounts stored in integer **paise**)
- **LangGraph** stateful conversational agent (`load_context → classify_and_extract → validate_business_rules → execute_or_prompt`)
- **Gemini** structured output + multimodal audio transcription (`google-genai`), with automatic **`deterministic_fallback`** mode when `GEMINI_API_KEY` is not set
- **Meta WhatsApp Cloud API** webhook (`GET/POST /webhooks/whatsapp`) + **Internal Simulator** (`POST /api/v1/simulator/whatsapp`) sharing the exact same agent, tools, and database
- **Simulated Paytm Payment Provider** + **Cash Collection & Rider Handover Reconciliation**

## Windows Setup (PowerShell)

1. Open PowerShell in `prototype/`:
   ```powershell
   cd c:\Users\anshy\Documents\hisaab_ai\prototype
   ```

2. Create and activate the virtual environment:
   ```powershell
   python -m venv .venv
   .\.venv\Scripts\Activate.ps1
   ```

3. Install dependencies:
   ```powershell
   pip install -r requirements.txt
   ```

4. Configure environment variables:
   ```powershell
   Copy-Item .env.example .env
   ```
   - Leave `GEMINI_API_KEY` blank to run in `deterministic_fallback` mode (supports the entire Golden Demo Flow and Hinglish queries offline).
   - Set `GEMINI_API_KEY` to enable live Gemini NLU and multimodal WhatsApp voice-note transcription.

5. Run the FastAPI server:
   ```powershell
   uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
   ```

6. Open interactive API documentation:
   - Swagger UI: http://127.0.0.1:8000/docs
   - Health & active AI mode: http://127.0.0.1:8000/health

## Merchant Dashboard Frontend (Next.js)

In a second PowerShell terminal:

```powershell
cd c:\Users\anshy\Documents\hisaab_ai\prototype\frontend
Copy-Item .env.local.example .env.local
npm install
npm run dev
```

Then open **http://localhost:3000** for the live Merchant Operations Dashboard + side-by-side WhatsApp Customer Simulator (with WebSocket real-time updates, voice note recording/presets, Dispute Resolution Centre, and Simulated Paytm / Cash Reconciliation).

## Running Automated Tests

```powershell
.\.venv\Scripts\pytest.exe -v
```

This runs:
- `tests/test_golden_demo.py`: Full 18-step Golden Demo Flow (48 → 50 prep count, delivery & dispute, ₹300 → ₹100 invoice correction, GPay via Paytm link verification, WebSocket push, duplicate webhook idempotency, single-counted monthly bill).
- `tests/test_api_and_rules.py`: Customer onboarding (`JOIN ANITA01`), Hinglish voice note simulation, payment-claim safeguard, cash collection vs Paytm volume isolation, and Meta webhook verification/deduplication.

## Demo Reset

To reset the database back to **Anita's Tiffins** (48 active subscribers, ₹100/meal, Riya Sharma `demo_customer_01`) at any time:

```powershell
Invoke-RestMethod -Method Post -Uri http://127.0.0.1:8000/api/v1/demo/reset
```
