import asyncio
import json
import logging
import time
from datetime import datetime, timezone
from typing import Any, Callable, Optional

import serial
import serial.tools.list_ports

from database import write_transaction
from events_store import append_event, build_snapshot, set_flag
from models import AssistanceRequest, DeviceBinding
from ws_hub import ws_hub

logger = logging.getLogger("saathi.server.serial")

# Map compact firmware dev_id (char[8]) to DB device_id and vice-versa
DEV_TO_DB = {
    "PC_01": "Patient_Controller_01",
    "PC_02": "Patient_Controller_02",
    "PC_03": "Patient_Controller_03",
    "GW_01": "Ward_Gateway_01",
}
DB_TO_DEV = {v: k for k, v in DEV_TO_DB.items()}


def to_firmware_dev_id(device_id: Optional[str]) -> str:
    if not device_id:
        return "PC_01"
    return DB_TO_DEV.get(device_id, device_id[:7])


def to_db_device_id(dev_id: Optional[str]) -> str:
    if not dev_id:
        return "Patient_Controller_01"
    return DEV_TO_DB.get(dev_id, dev_id)


class GatewaySerialBridge:
    """115200-baud PySerial bridge for Ward_Gateway_01 with HOST_PING, NVS replay sync, and OLED mirror."""

    def __init__(self, baudrate: int = 115200) -> None:
        self.baudrate = baudrate
        self.mode: str = "SIMULATED_HARDWARE_MODE"
        self.port_name: Optional[str] = None
        self.usb_pulled: bool = False
        self._conn: Optional[serial.Serial] = None
        self._task: Optional[asyncio.Task] = None
        self._stop = asyncio.Event()
        self._last_ping_sent_mono: float = 0.0
        self._on_packet: Optional[Callable[[dict], Any]] = None

    def set_packet_handler(self, handler: Callable[[dict], Any]) -> None:
        self._on_packet = handler

    def _scan_port(self) -> Optional[str]:
        if self.usb_pulled:
            return None
        try:
            for p in serial.tools.list_ports.comports():
                desc = f"{p.description} {p.manufacturer or ''} {p.hwid}".lower()
                if any(
                    tok in desc
                    for tok in (
                        "cp210",
                        "ch340",
                        "ftdi",
                        "esp32",
                        "usb serial",
                        "silicon labs",
                    )
                ):
                    return p.device
        except Exception:
            pass
        return None

    def _write_line(self, line: str) -> str:
        if self._conn and self._conn.is_open and not self.usb_pulled:
            try:
                payload = line if line.endswith("\n") else f"{line}\n"
                self._conn.write(payload.encode("utf-8"))
                self._conn.flush()
                return "USB_SERIAL_TX"
            except Exception as exc:
                logger.warning("Serial write failed (%s): %s", line.strip(), exc)
        return "SIMULATED_TX"

    def _persist_gateway_state(
        self, status: str, transport: str, port: Optional[str]
    ) -> None:
        try:
            with write_transaction() as db:
                set_flag(db, "serial_status", status)
                set_flag(db, "serial_port", port or "")
                set_flag(db, "serial_mode", self.mode)
                gw = (
                    db.query(DeviceBinding)
                    .filter(DeviceBinding.device_id == "Ward_Gateway_01")
                    .first()
                )
                if gw:
                    gw.link_status = status
                    gw.transport = transport
                    gw.oled_line2 = (
                        f"USB:OK ESP:{status}"
                        if transport == "USB"
                        else f"USB:{'OFF' if status == 'DOWN' else 'SIM'} ESP:{status}"
                    )
                    gw.last_heartbeat = datetime.now(timezone.utc)
        except Exception as exc:
            logger.debug("Gateway state sync skipped: %s", exc)

    def send_ack(
        self,
        req_id: str,
        bed_id: str,
        device_id: Optional[str] = None,
        device_seq: Optional[int] = None,
    ) -> str:
        dev = to_firmware_dev_id(device_id)
        seq = device_seq if device_seq is not None else 0
        return self._write_line(f"ACK:{dev}:{seq}")

    def send_resolve(
        self, device_id: Optional[str], device_seq: Optional[int]
    ) -> str:
        dev = to_firmware_dev_id(device_id)
        seq = device_seq if device_seq is not None else 0
        return self._write_line(f"RESOLVE:{dev}:{seq}")

    def send_rebind(self, device_id: Optional[str], new_bed_id: str) -> str:
        dev = to_firmware_dev_id(device_id)
        return self._write_line(f"REBIND:{dev}:{new_bed_id}")

    def send_synced(self, dev: str, seq: int) -> str:
        return self._write_line(f"SYNCED:{dev}:{seq}")

    def set_usb_pulled(self, pulled: bool) -> None:
        self.usb_pulled = pulled
        if pulled and self._conn and self._conn.is_open:
            try:
                self._conn.close()
            except Exception:
                pass
            self._conn = None
        if pulled:
            self.mode = "SIMULATED_HARDWARE_MODE"
        self._persist_gateway_state(
            "DOWN" if pulled else "UP",
            "USB_DETACHED" if pulled else ("USB" if self._conn else "SIMULATED"),
            None if pulled else self.port_name,
        )

    async def emit_gateway_state(
        self,
        *,
        oled_line1: Optional[str] = None,
        oled_line2: Optional[str] = None,
        oled_line3: Optional[str] = None,
        buzzer_active: Optional[bool] = None,
        rssi: Optional[int] = None,
        crc_err: Optional[int] = None,
        nodes_online: Optional[int] = None,
        queue_len: Optional[int] = None,
        record_event: bool = False,
    ) -> None:
        with write_transaction() as db:
            gw = (
                db.query(DeviceBinding)
                .filter(DeviceBinding.device_id == "Ward_Gateway_01")
                .first()
            )
            if gw:
                if oled_line1 is not None:
                    gw.oled_line1 = oled_line1[:30]
                if oled_line2 is not None:
                    gw.oled_line2 = oled_line2[:30]
                if oled_line3 is not None:
                    gw.oled_line3 = oled_line3[:30]
                if buzzer_active is not None:
                    gw.buzzer_active = buzzer_active
                if rssi is not None and rssi != 0:
                    gw.rssi_dbm = rssi
                if crc_err is not None:
                    gw.crc_errors = crc_err
                gw.packets_rx += 1
                gw.last_heartbeat = datetime.now(timezone.utc)

            if nodes_online is not None:
                set_flag(db, "esp_now_status", "UP" if nodes_online > 0 else "DEGRADED")

            pending = (
                db.query(AssistanceRequest)
                .filter(AssistanceRequest.status.in_(["DELIVERED", "ESCALATED"]))
                .order_by(AssistanceRequest.created_at.desc())
                .all()
            )
            if gw and oled_line3 is None:
                if pending:
                    top = pending[0]
                    gw.oled_line3 = f"BED {top.bed_id} | {top.request_type[:8]}"[:30]
                    gw.buzzer_active = True
                else:
                    gw.oled_line3 = "WARD 2 MONITORING"
                    gw.buzzer_active = False

            if record_event:
                append_event(
                    db,
                    actor="Ward_Gateway_01",
                    category="DEVICE",
                    event_type="gateway.state",
                    entity_type="DEVICE",
                    entity_id="Ward_Gateway_01",
                    payload={
                        "oled_line1": gw.oled_line1 if gw else "",
                        "oled_line2": gw.oled_line2 if gw else "",
                        "oled_line3": gw.oled_line3 if gw else "",
                        "buzzer_active": gw.buzzer_active if gw else False,
                        "queue_len": queue_len if queue_len is not None else len(pending),
                        "nodes_online": nodes_online,
                    },
                )
            db.commit()
            snap = build_snapshot(db)

        snap_dict = snap.model_dump(mode="json")
        gw_payload = {
            "oled_line1": oled_line1,
            "oled_line2": oled_line2,
            "oled_line3": oled_line3,
            "buzzer_active": buzzer_active,
            "queue_len": queue_len,
            "nodes_online": nodes_online,
            "rssi": rssi,
            "crc_err": crc_err,
        }
        await ws_hub.emit_envelope(
            event_type="gateway.state",
            seq=snap.latest_seq,
            ts=snap.server_now,
            data={"gateway": gw_payload, "snapshot": snap_dict},
            extras={"gateway": gw_payload, "snapshot": snap_dict},
        )

    async def start(self) -> None:
        self._stop.clear()
        self._task = asyncio.create_task(self._loop())

    async def stop(self) -> None:
        self._stop.set()
        if self._conn and self._conn.is_open:
            try:
                self._conn.close()
            except Exception:
                pass
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass

    async def _loop(self) -> None:
        while not self._stop.is_set():
            if self.usb_pulled:
                await asyncio.sleep(1.0)
                continue

            if self._conn is None or not self._conn.is_open:
                port = await asyncio.to_thread(self._scan_port)
                if port:
                    try:
                        conn = await asyncio.to_thread(
                            serial.Serial, port, self.baudrate, timeout=0.15
                        )
                        self._conn = conn
                        self.port_name = port
                        self.mode = "HARDWARE"
                        self._last_ping_sent_mono = 0.0
                        self._persist_gateway_state("UP", "USB", port)
                        with write_transaction() as db:
                            append_event(
                                db,
                                actor="SERIAL_BRIDGE",
                                category="DEVICE",
                                event_type="device.usb.attached",
                                entity_type="DEVICE",
                                entity_id="Ward_Gateway_01",
                                payload={"port": port, "baud": self.baudrate},
                            )
                        logger.info("ESP32 Ward Gateway attached on %s", port)
                    except Exception:
                        self._conn = None
                        self.mode = "SIMULATED_HARDWARE_MODE"
                        self.port_name = None
                        self._persist_gateway_state("UP", "SIMULATED", None)
                else:
                    self.mode = "SIMULATED_HARDWARE_MODE"
                    self.port_name = None
                    self._persist_gateway_state("UP", "SIMULATED", None)
                await asyncio.sleep(3.0)
                continue

            # Send HOST_PING every 1000ms so gateway keeps USB:OK and flushes NVS replay queue
            now_mono = time.monotonic()
            if (now_mono - self._last_ping_sent_mono) >= 1.0:
                self._last_ping_sent_mono = now_mono
                await asyncio.to_thread(self._write_line, "HOST_PING")

            try:
                line = await asyncio.to_thread(self._conn.readline)
                if line:
                    raw = line.decode("utf-8", errors="ignore").strip()
                    if raw.startswith("{") and self._on_packet:
                        pkt = json.loads(raw)
                        await self._on_packet(pkt)
            except Exception as exc:
                logger.warning("Serial read error on %s: %s", self.port_name, exc)
                try:
                    self._conn.close()
                except Exception:
                    pass
                self._conn = None
                self.mode = "SIMULATED_HARDWARE_MODE"
                self.port_name = None
                self._persist_gateway_state("DEGRADED", "SIMULATED", None)
                await asyncio.sleep(2.0)

            await asyncio.sleep(0.03)


gateway_serial = GatewaySerialBridge()
