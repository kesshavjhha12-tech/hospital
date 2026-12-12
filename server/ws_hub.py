import json
from datetime import datetime, timezone
from typing import Any, Optional
from fastapi import APIRouter, Depends, WebSocket
from sqlalchemy import func
from sqlalchemy.orm import Session

from database import get_db
from models import AssistanceRequest, EventLog

router = APIRouter(tags=["Health & Audit"])


class WebSocketHub:
    """Unified WebSocket hub emitting canonical { v: 1, seq, ts, type, op_id, data } envelopes."""

    def __init__(self) -> None:
        self.clients: list[WebSocket] = []

    async def connect(self, ws: WebSocket) -> None:
        await ws.accept()
        self.clients.append(ws)

    def disconnect(self, ws: WebSocket) -> None:
        if ws in self.clients:
            self.clients.remove(ws)

    async def broadcast(self, message: dict[str, Any]) -> None:
        raw = json.dumps(message, default=str)
        dead: list[WebSocket] = []
        for client in list(self.clients):
            try:
                await client.send_text(raw)
            except Exception:
                dead.append(client)
        for d in dead:
            self.disconnect(d)

    async def emit_envelope(
        self,
        *,
        event_type: str,
        seq: int,
        data: dict[str, Any],
        op_id: Optional[str] = None,
        ts: Optional[str] = None,
        extras: Optional[dict[str, Any]] = None,
    ) -> None:
        envelope: dict[str, Any] = {
            "v": 1,
            "seq": seq,
            "ts": ts or datetime.now(timezone.utc).isoformat(),
            "type": event_type,
            "op_id": op_id,
            "data": data,
        }
        if extras:
            envelope.update(extras)
        await self.broadcast(envelope)


ws_hub = WebSocketHub()


@router.get("/api/health")
def api_health(db: Session = Depends(get_db)):
    from serial_bridge import gateway_serial
    from events_store import verify_hash_chain

    latest_seq = db.query(func.max(EventLog.seq)).scalar() or 0
    active_cb = (
        db.query(AssistanceRequest)
        .filter(AssistanceRequest.status.in_(["DELIVERED", "ACKNOWLEDGED", "ESCALATED"]))
        .count()
    )
    return {
        "status": "ok",
        "serial_mode": gateway_serial.mode,
        "serial_port": gateway_serial.port_name,
        "latest_seq": latest_seq,
        "active_carebridge_requests": active_cb,
        "chain_intact": verify_hash_chain(db),
        "server_now": datetime.now(timezone.utc).isoformat(),
    }


@router.get("/api/audit/verify")
def verify_audit_chain(db: Session = Depends(get_db)):
    from events_store import verify_hash_chain

    rows = db.query(EventLog).order_by(EventLog.seq.asc()).all()
    intact = verify_hash_chain(db)
    return {
        "chain_intact": intact,
        "verified_count": len(rows),
        "min_seq": rows[0].seq if rows else 0,
        "max_seq": rows[-1].seq if rows else 0,
        "latest_hash": rows[-1].row_hash if rows else ("0" * 64),
    }
