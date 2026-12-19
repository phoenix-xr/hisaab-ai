from collections import defaultdict
from datetime import datetime
from typing import Any

from fastapi import WebSocket

from app.core.timezone import now_ist


class DashboardWebSocketManager:
    """Broadcast real-time state updates to connected merchant dashboard clients."""

    def __init__(self) -> None:
        self._merchant_connections: dict[str, set[WebSocket]] = defaultdict(set)
        self._global_connections: set[WebSocket] = set()

    async def connect(self, websocket: WebSocket, merchant_id: str | None = None) -> None:
        await websocket.accept()
        if merchant_id:
            self._merchant_connections[merchant_id].add(websocket)
        else:
            self._global_connections.add(websocket)

    def disconnect(self, websocket: WebSocket, merchant_id: str | None = None) -> None:
        if merchant_id and merchant_id in self._merchant_connections:
            self._merchant_connections[merchant_id].discard(websocket)
        self._global_connections.discard(websocket)

    async def broadcast(self, event_type: str, merchant_id: str, payload: dict[str, Any]) -> None:
        message = {
            "event": event_type,
            "merchant_id": merchant_id,
            "timestamp": now_ist().isoformat(),
            "data": payload,
        }
        targets = list(self._merchant_connections.get(merchant_id, set())) + list(self._global_connections)
        stale: list[tuple[WebSocket, str | None]] = []

        for ws in targets:
            try:
                await ws.send_json(message)
            except Exception:
                owner = merchant_id if ws in self._merchant_connections.get(merchant_id, set()) else None
                stale.append((ws, owner))

        for ws, owner in stale:
            self.disconnect(ws, owner)


ws_manager = DashboardWebSocketManager()
