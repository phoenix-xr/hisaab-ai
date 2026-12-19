import asyncio
from contextlib import asynccontextmanager

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware

from app.api import (
    billing_payments,
    dashboard,
    disputes,
    health,
    orders_deliveries,
    simulator,
    whatsapp,
)
from app.core.config import get_settings
from app.core.database import SessionLocal, init_db
from app.core.ws import ws_manager
from app.services.seed import seed_demo_data
from app.services.twilio_poller import run_twilio_poller


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    db = SessionLocal()
    try:
        seed_demo_data(db, reset=False)
    finally:
        db.close()

    stop_event = asyncio.Event()
    poller_task = asyncio.create_task(run_twilio_poller(stop_event))
    try:
        yield
    finally:
        stop_event.set()
        await poller_task


settings = get_settings()

app = FastAPI(
    title=settings.app_name,
    description=(
        "Paytm Hisaab AI — WhatsApp-first subscription operations, LangGraph transactional agent, "
        "dispute resolution centre, deterministic billing, and Paytm/Cash reconciliation backend."
    ),
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list or ["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(health.router)
app.include_router(dashboard.router)
app.include_router(orders_deliveries.router)
app.include_router(disputes.router)
app.include_router(billing_payments.router)
app.include_router(whatsapp.router)
app.include_router(simulator.router)


@app.websocket("/ws/dashboard")
async def dashboard_ws_global(websocket: WebSocket) -> None:
    await ws_manager.connect(websocket)
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        ws_manager.disconnect(websocket)


@app.websocket("/ws/dashboard/{merchant_id}")
async def dashboard_ws_merchant(websocket: WebSocket, merchant_id: str) -> None:
    await ws_manager.connect(websocket, merchant_id=merchant_id)
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        ws_manager.disconnect(websocket, merchant_id=merchant_id)
