import logging
from contextlib import asynccontextmanager
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware

from database import Base, SessionLocal, db_session, engine
from routers import carebridge, devices, onevisit, safety, system
from schemas import CareBridgeCreateRequest
from seed import seed_database
from serial_bridge import serial_bridge
from state_manager import build_snapshot, ws_manager

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)


async def _handle_serial_call(payload: dict) -> None:
    req_id = payload.get("req_id")
    bed_id = str(payload.get("bed", "102"))
    req_type = payload.get("type", "DIRECT_NURSE_CALL")
    if req_type not in (
        "DIRECT_NURSE_CALL",
        "WATER",
        "BATHROOM",
        "POSITION",
        "DISCOMFORT",
    ):
        req_type = "DIRECT_NURSE_CALL"

    cb_req = CareBridgeCreateRequest(
        request_id=req_id,
        bed_id=bed_id,
        request_type=req_type,
        source="PHYSICAL_BUTTON",
        notes="Ingested via ESP32 USB Serial Ward Gateway",
    )
    with db_session() as db:
        await carebridge.process_carebridge_request(db, cb_req)


@asynccontextmanager
async def lifespan(app: FastAPI):
    Base.metadata.create_all(bind=engine)
    with SessionLocal() as db:
        seed_database(db)
    serial_bridge.set_event_handler(_handle_serial_call)
    await serial_bridge.start()
    try:
        yield
    finally:
        await serial_bridge.stop()


app = FastAPI(
    title="SAATHI — Hospital Coordination System (CODERED 2026)",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(onevisit.router)
app.include_router(carebridge.router)
app.include_router(devices.router)
app.include_router(safety.router)
app.include_router(system.router)


@app.get("/health")
def health():
    return {
        "status": "ok",
        "service": "SAATHI Backend",
        "serial_mode": serial_bridge.mode,
        "serial_port": serial_bridge.port_name,
    }


@app.websocket("/ws/events")
async def websocket_events(websocket: WebSocket):
    await ws_manager.connect(websocket)
    try:
        with SessionLocal() as db:
            snap = build_snapshot(db)
        await websocket.send_json(
            {"type": "SNAPSHOT_INIT", "snapshot": snap.model_dump(mode="json")}
        )
        while True:
            msg = await websocket.receive_text()
            if msg == "ping":
                await websocket.send_text("pong")
    except WebSocketDisconnect:
        ws_manager.disconnect(websocket)
    except Exception:
        ws_manager.disconnect(websocket)
