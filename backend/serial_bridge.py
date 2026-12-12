import asyncio
import json
import logging
from datetime import datetime, timezone
from typing import Callable, Optional

import serial
import serial.tools.list_ports

from database import db_session
from models import DeviceBinding
from state_manager import log_audit, set_state_flag

logger = logging.getLogger("saathi.serial")


class SerialBridge:
    """Background USB Serial bridge for ESP32 Ward Gateway (115200 baud) with graceful simulation fallback."""

    def __init__(self, baudrate: int = 115200) -> None:
        self.baudrate = baudrate
        self.mode: str = "SIMULATED_HARDWARE_MODE"
        self.port_name: Optional[str] = None
        self._serial_conn: Optional[serial.Serial] = None
        self._task: Optional[asyncio.Task] = None
        self._stop_event = asyncio.Event()
        self._on_carebridge_event: Optional[Callable[[dict], asyncio.Future]] = None
        self.tx_history: list[str] = []

    def set_event_handler(self, handler: Callable[[dict], asyncio.Future]) -> None:
        self._on_carebridge_event = handler

    def _detect_esp32_port(self) -> Optional[str]:
        try:
            ports = list(serial.tools.list_ports.comports())
            for p in ports:
                desc = f"{p.description} {p.manufacturer or ''} {p.hwid}".lower()
                if any(
                    token in desc
                    for token in ("cp210", "ch340", "ftdi", "esp32", "usb serial", "silicon labs")
                ):
                    return p.device
        except Exception as exc:
            logger.debug("Serial port scan skipped: %s", exc)
        return None

    def _sync_device_mode(self, mode: str, port_name: Optional[str]) -> None:
        try:
            with db_session() as db:
                set_state_flag(db, "serial_mode", mode)
                set_state_flag(db, "serial_port", port_name or "")
                now = datetime.now(timezone.utc)
                for dev in db.query(DeviceBinding).all():
                    dev.mode = mode
                    dev.last_heartbeat = now
        except Exception as exc:
            logger.warning("Could not persist serial mode to DB: %s", exc)

    def send_ack(self, req_id: str) -> str:
        cmd = f"ACK:{req_id}\n"
        self.tx_history.append(cmd.strip())
        if len(self.tx_history) > 50:
            self.tx_history = self.tx_history[-50:]

        if self._serial_conn and self._serial_conn.is_open:
            try:
                self._serial_conn.write(cmd.encode("utf-8"))
                self._serial_conn.flush()
                logger.info("Sent serial ACK over %s: %s", self.port_name, cmd.strip())
                return "HARDWARE_TX"
            except Exception as exc:
                logger.warning("Serial write failed, falling back to simulated TX: %s", exc)

        logger.info("[SIMULATED_HARDWARE_MODE] Ward_Gateway_01 TX -> %s", cmd.strip())
        return "SIMULATED_TX"

    async def start(self) -> None:
        self._stop_event.clear()
        self._task = asyncio.create_task(self._run_loop())

    async def stop(self) -> None:
        self._stop_event.set()
        if self._serial_conn and self._serial_conn.is_open:
            try:
                self._serial_conn.close()
            except Exception:
                pass
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass

    async def _run_loop(self) -> None:
        while not self._stop_event.is_set():
            if self._serial_conn is None or not self._serial_conn.is_open:
                detected = await asyncio.to_thread(self._detect_esp32_port)
                if detected:
                    try:
                        conn = await asyncio.to_thread(
                            serial.Serial, detected, self.baudrate, timeout=0.2
                        )
                        self._serial_conn = conn
                        self.port_name = detected
                        self.mode = "HARDWARE"
                        self._sync_device_mode("HARDWARE", detected)
                        with db_session() as db:
                            log_audit(
                                db,
                                actor="SERIAL_BRIDGE",
                                category="DEVICE",
                                action="ESP32_GATEWAY_CONNECTED",
                                entity_type="DEVICE",
                                entity_id="Ward_Gateway_01",
                                details=f"Connected on {detected} at {self.baudrate} baud",
                            )
                        logger.info("Connected to ESP32 Ward Gateway on %s", detected)
                    except Exception as exc:
                        logger.debug("Unable to open serial port %s: %s", detected, exc)
                        self._serial_conn = None
                        self.mode = "SIMULATED_HARDWARE_MODE"
                        self.port_name = None
                        self._sync_device_mode("SIMULATED_HARDWARE_MODE", None)
                else:
                    if self.mode != "SIMULATED_HARDWARE_MODE":
                        self.mode = "SIMULATED_HARDWARE_MODE"
                        self.port_name = None
                        self._sync_device_mode("SIMULATED_HARDWARE_MODE", None)
                    else:
                        self._sync_device_mode("SIMULATED_HARDWARE_MODE", None)

                await asyncio.sleep(3.0)
                continue

            # Read JSON lines from ESP32 Ward Gateway
            try:
                raw_line = await asyncio.to_thread(self._serial_conn.readline)
                if raw_line:
                    text = raw_line.decode("utf-8", errors="ignore").strip()
                    if text.startswith("{"):
                        payload = json.loads(text)
                        if payload.get("event") == "CALL" and self._on_carebridge_event:
                            await self._on_carebridge_event(payload)
            except Exception as exc:
                logger.warning("Serial read error on %s: %s", self.port_name, exc)
                try:
                    self._serial_conn.close()
                except Exception:
                    pass
                self._serial_conn = None
                self.mode = "SIMULATED_HARDWARE_MODE"
                self.port_name = None
                self._sync_device_mode("SIMULATED_HARDWARE_MODE", None)
                await asyncio.sleep(2.0)

            await asyncio.sleep(0.05)


serial_bridge = SerialBridge()
