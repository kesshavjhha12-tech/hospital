import asyncio
import logging
from contextlib import asynccontextmanager
from typing import Optional

from fastapi import FastAPI, Query, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import func

from database import Base, SessionLocal, engine, ensure_schema_columns
from events_store import build_snapshot, utcnow_iso
from models import AssistanceRequest, Doctor, EventLog, OpdSlot
from routers import (
    auth,
    carebridge,
    clinical,
    demo,
    devices,
    emergency,
    evals,
    finance,
    inventory,
    onevisit,
    receptionist,
    system,
    voice,
)
from schemas import CareBridgeActionRequest, CareBridgeCreateRequest
from seed import (
    ensure_active_opd_queue,
    ensure_finance_and_inventory,
    ensure_receptionist_sessions,
    seed_database,
)
from serial_bridge import gateway_serial, to_db_device_id
from ws_hub import router as ws_hub_router, ws_hub

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)


async def _on_serial_packet(pkt: dict) -> None:
    evt = pkt.get("event")

    if evt == "CALL":
        fw_dev = str(pkt.get("dev") or pkt.get("device_id") or "PC_01")
        db_dev = to_db_device_id(fw_dev)
        seq = pkt.get("seq")
        bed_id = str(pkt.get("bed", "102"))
        replayed = bool(pkt.get("replayed", pkt.get("late", False)))
        req_type = pkt.get("type", "DIRECT_NURSE_CALL")
        if req_type not in (
            "DIRECT_NURSE_CALL",
            "WATER",
            "BATHROOM",
            "POSITION",
            "DISCOMFORT",
        ):
            req_type = "DIRECT_NURSE_CALL"

        await carebridge.handle_carebridge_create(
            CareBridgeCreateRequest(
                request_id=pkt.get("req_id"),
                device_id=db_dev,
                device_seq=int(seq) if seq is not None else None,
                bed_id=bed_id,
                request_type=req_type,
                source="PHYSICAL_BUTTON",
                received_late=replayed,
                notes=(
                    "Replayed from ESP32 Gateway NVS after USB reconnect"
                    if replayed
                    else "Ingested from ESP32 Ward Gateway over USB Serial"
                ),
            )
        )
        if seq is not None:
            gateway_serial.send_synced(fw_dev, int(seq))
        await gateway_serial.emit_gateway_state(
            oled_line3=f"BED {bed_id} | {req_type[:8]}",
            buzzer_active=True,
            record_event=True,
        )
        return

    if evt == "GW_ACK":
        fw_dev = str(pkt.get("dev") or "PC_01")
        db_dev = to_db_device_id(fw_dev)
        seq = pkt.get("seq")
        bed_id = str(pkt.get("bed", "102"))

        target_id: Optional[str] = None
        with SessionLocal() as db:
            q = db.query(AssistanceRequest).filter(
                AssistanceRequest.status.in_(["DELIVERED", "ESCALATED"])
            )
            match = None
            if seq is not None:
                match = q.filter(
                    AssistanceRequest.device_id == db_dev,
                    AssistanceRequest.device_seq == int(seq),
                ).first()
            if not match:
                match = (
                    q.filter(AssistanceRequest.bed_id == bed_id)
                    .order_by(AssistanceRequest.created_at.desc())
                    .first()
                )
            if match:
                target_id = match.id

        if target_id:
            await carebridge.acknowledge_request(
                target_id,
                CareBridgeActionRequest(
                    actor="Ward_Gateway_01",
                    ack_origin="gateway button",
                ),
            )
        await gateway_serial.emit_gateway_state(
            oled_line3=f"ACK B{bed_id} GW BTN",
            record_event=True,
        )
        return

    if evt == "GW_HB":
        nodes_online = int(pkt.get("nodes_online", 0))
        queue_len = int(pkt.get("queue_len", 0))
        rssi = int(pkt.get("rssi", 0))
        crc_err = int(pkt.get("crc_err", 0))
        await gateway_serial.emit_gateway_state(
            oled_line1=f"GW-01 RF:{'OK' if nodes_online > 0 else '--'} USB:OK",
            oled_line2=f"Q:{queue_len} N:{nodes_online} R:{rssi}",
            buzzer_active=queue_len > 0,
            rssi=rssi,
            crc_err=crc_err,
            nodes_online=nodes_online,
            queue_len=queue_len,
            record_event=False,
        )


async def _tick_broadcaster(stop_event: asyncio.Event) -> None:
    while not stop_event.is_set():
        try:
            await asyncio.sleep(2.0)
            if ws_hub.clients:
                with SessionLocal() as db:
                    latest_seq = db.query(func.max(EventLog.seq)).scalar() or 0
                now_iso = utcnow_iso()
                await ws_hub.emit_envelope(
                    event_type="tick",
                    seq=latest_seq,
                    ts=now_iso,
                    data={"server_now": now_iso, "latest_seq": latest_seq},
                    extras={"server_now": now_iso, "latest_seq": latest_seq},
                )
        except asyncio.CancelledError:
            break
        except Exception:
            pass


@asynccontextmanager
async def lifespan(app: FastAPI):
    Base.metadata.create_all(bind=engine)
    ensure_schema_columns()
    with SessionLocal() as db:
        seed_database(db)
        kavitha = db.query(Doctor).filter(Doctor.name == "Dr. Kavitha Rao").first()
        if kavitha:
            active_count = (
                db.query(OpdSlot)
                .filter(
                    OpdSlot.doctor_id == kavitha.id,
                    OpdSlot.status.in_(["BOOKED", "WAITING", "ARRIVED", "EN_ROUTE", "CONFIRMED"]),
                    OpdSlot.patient_id.isnot(None),
                )
                .count()
            )
            if active_count == 0:
                ensure_active_opd_queue(db)
        ensure_finance_and_inventory(db)
        ensure_receptionist_sessions(db)

    gateway_serial.set_packet_handler(_on_serial_packet)
    await gateway_serial.start()

    stop_tick = asyncio.Event()
    tick_task = asyncio.create_task(_tick_broadcaster(stop_tick))
    try:
        yield
    finally:
        stop_tick.set()
        tick_task.cancel()
        try:
            await tick_task
        except asyncio.CancelledError:
            pass
        await gateway_serial.stop()


app = FastAPI(
    title="SAATHI Hospital Command Center API",
    version="2.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def attach_actor_context(request: Request, call_next):
    actor_payload = None
    auth_hdr = request.headers.get("authorization", "")
    token = (
        auth_hdr.split(" ", 1)[1].strip()
        if auth_hdr.lower().startswith("bearer ")
        else request.headers.get("x-saathi-token", "").strip()
    )
    if token:
        user = auth.verify_token(token)
        if user:
            actor_payload = {
                "actor_role": str(user.get("role", "STAFF")),
                "actor_name": str(user.get("name", "Staff")),
            }
    elif request.headers.get("x-saathi-role"):
        actor_payload = {
            "actor_role": request.headers.get("x-saathi-role", "STAFF"),
            "actor_name": request.headers.get("x-saathi-actor", "Staff"),
        }

    ctx_token = auth.set_request_actor(actor_payload)
    try:
        return await call_next(request)
    finally:
        auth.reset_request_actor(ctx_token)


app.include_router(auth.router)
app.include_router(carebridge.router)
app.include_router(clinical.router)
app.include_router(emergency.router)
app.include_router(emergency.plural_router)
app.include_router(onevisit.router)
app.include_router(onevisit.slots_router)
app.include_router(voice.router)
app.include_router(devices.router)
app.include_router(system.router)
app.include_router(demo.router)
app.include_router(evals.router)
app.include_router(finance.router)
app.include_router(inventory.router)
app.include_router(receptionist.router)
app.include_router(ws_hub_router)


@app.get("/health")
def health():
    return {
        "status": "ok",
        "serial_mode": gateway_serial.mode,
        "serial_port": gateway_serial.port_name,
    }


@app.websocket("/ws")
async def websocket_endpoint(
    websocket: WebSocket,
    since: Optional[int] = Query(default=None),
):
    await ws_hub.connect(websocket)
    try:
        with SessionLocal() as db:
            latest_seq = db.query(func.max(EventLog.seq)).scalar() or 0
            snap = build_snapshot(db)

            if (
                since is not None
                and 0 <= since <= latest_seq
                and (latest_seq - since) <= 5000
            ):
                missed = (
                    db.query(EventLog)
                    .filter(EventLog.seq > since)
                    .order_by(EventLog.seq.asc())
                    .all()
                )
                events_list = [
                    {
                        "seq": e.seq,
                        "ts": e.ts,
                        "actor": e.actor,
                        "category": e.category,
                        "event_type": e.event_type,
                        "entity_type": e.entity_type,
                        "entity_id": e.entity_id,
                        "op_id": e.op_id,
                        "payload_json": e.payload_json,
                        "prev_hash": e.prev_hash,
                        "row_hash": e.row_hash,
                    }
                    for e in missed
                ]
                snap_dict = snap.model_dump(mode="json")
                await websocket.send_json(
                    {
                        "v": 1,
                        "seq": latest_seq,
                        "ts": snap.server_now,
                        "type": "resumed",
                        "op_id": None,
                        "since": since,
                        "latest_seq": latest_seq,
                        "events": events_list,
                        "snapshot": snap_dict,
                        "data": {
                            "since": since,
                            "latest_seq": latest_seq,
                            "events": events_list,
                            "snapshot": snap_dict,
                        },
                    }
                )
            else:
                snap_dict = snap.model_dump(mode="json")
                await websocket.send_json(
                    {
                        "v": 1,
                        "seq": latest_seq,
                        "ts": snap.server_now,
                        "type": "snapshot",
                        "op_id": None,
                        "snapshot": snap_dict,
                        "data": {"snapshot": snap_dict},
                    }
                )

        while True:
            msg = await websocket.receive_text()
            if msg == "ping":
                now_iso = utcnow_iso()
                await websocket.send_json(
                    {
                        "v": 1,
                        "seq": 0,
                        "ts": now_iso,
                        "type": "pong",
                        "op_id": None,
                        "server_now": now_iso,
                        "data": {"server_now": now_iso},
                    }
                )
    except WebSocketDisconnect:
        ws_hub.disconnect(websocket)
    except Exception:
        ws_hub.disconnect(websocket)
