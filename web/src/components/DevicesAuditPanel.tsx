"use client";

import React, { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import StatusBadge from "@/components/StatusBadge";
import type { DeviceBinding, EventRow, Snapshot } from "@/types/saathi";

interface DevicesAuditPanelProps {
  snapshot: Snapshot;
  nowMs: number;
  clockOffsetMs: number;
  compactDensity: boolean;
  selectedKey: string | null;
  onSelectDevice: (dev: DeviceBinding) => void;
  onSelectAudit: (ev: EventRow) => void;
  onRebindBed: (payload: {
    device_id: string;
    bed_id: string;
    new_patient_id: number | null;
  }) => Promise<void>;
}

function GatewayOledMirror({ gateway }: { gateway?: DeviceBinding }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;

    ctx.fillStyle = "#0F172A";
    ctx.fillRect(0, 0, 256, 128);

    ctx.strokeStyle = "#334155";
    ctx.lineWidth = 2;
    ctx.strokeRect(2, 2, 252, 124);

    ctx.fillStyle = "#F8FAFC";
    ctx.font = "bold 16px monospace";
    ctx.fillText(gateway?.oled_line1 || "WARD 2 GATEWAY", 14, 34);

    ctx.fillStyle = "#CBD5E1";
    ctx.font = "14px monospace";
    ctx.fillText(gateway?.oled_line2 || "LINK: UP", 14, 66);

    ctx.fillStyle = gateway?.buzzer_active ? "#F87171" : "#34D399";
    ctx.font = "bold 14px monospace";
    ctx.fillText(gateway?.oled_line3 || "IDLE", 14, 100);
  }, [gateway]);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-sm font-semibold text-[var(--text-1)]">
            Gateway OLED Mirror
          </h3>
          <p className="text-[11px] text-[var(--text-2)]">
            Live 128x64 physical SSD1306 display feed
          </p>
        </div>
        <StatusBadge
          status={gateway?.buzzer_active ? "CRIT" : "OK"}
          label={gateway?.buzzer_active ? "Buzzer On" : "Silent"}
        />
      </div>

      {/* Matte physical-device hardware bezel */}
      <div className="rounded-xl border border-[#334155] bg-[#1E293B] p-3 shadow-[var(--shadow-card)]">
        <div className="mb-1.5 flex items-center justify-between num text-[9px] text-[#94A3B8]">
          <span>GW-01 · SSD1306 I2C</span>
          <span>128×64 PX</span>
        </div>
        <canvas
          ref={canvasRef}
          width={256}
          height={128}
          className="w-full rounded-md border border-[#334155] bg-[#0F172A]"
        />
      </div>

      <div className="grid grid-cols-3 gap-2 num text-[11px]">
        <div className="rounded-lg border border-[var(--line)] bg-[var(--bg-0)] p-2.5">
          <div className="text-[10px] font-medium text-[var(--text-3)]">Port / Link</div>
          <div className="mt-0.5 font-semibold text-[var(--text-1)]">
            {snapshotOrPort(gateway?.transport, gateway?.link_status)}
          </div>
        </div>
        <div className="rounded-lg border border-[var(--line)] bg-[var(--bg-0)] p-2.5">
          <div className="text-[10px] font-medium text-[var(--text-3)]">Packets RX/TX</div>
          <div className="mt-0.5 font-semibold text-[var(--text-1)]">
            {gateway?.packets_rx ?? 0} / {gateway?.packets_tx ?? 0}
          </div>
        </div>
        <div className="rounded-lg border border-[var(--line)] bg-[var(--bg-0)] p-2.5">
          <div className="text-[10px] font-medium text-[var(--text-3)]">CRC Errors</div>
          <div className="mt-0.5 font-semibold text-[var(--text-1)]">
            {gateway?.crc_errors ?? 0}
          </div>
        </div>
      </div>
    </div>
  );
}

function snapshotOrPort(transport?: string, status?: string): string {
  return `${transport || "SIM"} · ${status || "UP"}`;
}

export default function DevicesAuditPanel({
  snapshot,
  nowMs,
  clockOffsetMs,
  compactDensity,
  selectedKey,
  onSelectDevice,
  onSelectAudit,
  onRebindBed,
}: DevicesAuditPanelProps) {
  const [rebindDevice, setRebindDevice] = useState<DeviceBinding | null>(null);
  const [targetBed, setTargetBed] = useState("102");
  const [targetPatId, setTargetPatId] = useState<string>("");
  const [scrollTop, setScrollTop] = useState(0);

  const serverNowMs = nowMs + clockOffsetMs;
  const gateway = snapshot.devices.find(
    (d) => d.device_type === "WARD_GATEWAY"
  );

  const auditRowPx = 34;
  const viewportPx = 270;
  const totalEvents = snapshot.events.length;
  const startIndex = Math.max(0, Math.floor(scrollTop / auditRowPx) - 3);
  const visibleCount = Math.ceil(viewportPx / auditRowPx) + 6;
  const endIndex = Math.min(totalEvents, startIndex + visibleCount);
  const visibleEvents = snapshot.events.slice(startIndex, endIndex);

  const rowHeight = compactDensity ? "h-[32px]" : "h-[48px]";

  return (
    <div className="grid h-full min-w-0 grid-rows-[auto_1fr] gap-4 overflow-hidden">
      <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-[340px_1fr]">
        <section className="surface-card min-w-0 p-4">
          <GatewayOledMirror gateway={gateway} />
        </section>

        <section className="surface-card flex min-w-0 flex-col overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] px-4 py-3">
            <div>
              <h2 className="text-sm font-semibold text-[var(--text-1)]">
                Ward Hardware &amp; Bed Controllers
              </h2>
              <p className="text-xs text-[var(--text-2)]">
                Live ESP-NOW signal quality, battery health, and patient-bed bindings
              </p>
            </div>
            <span className="rounded-full border border-[var(--line)] bg-[var(--bg-2)] px-2.5 py-0.5 num text-[11px] font-medium text-[var(--text-2)]">
              Serial: {snapshot.serial_port || "SIMULATED 115200"}
            </span>
          </div>

          <div className="flex-1 overflow-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="bg-[var(--bg-2)]">
                <tr className="border-b border-[var(--line)] text-[11px] font-semibold text-[var(--text-2)]">
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-2.5 py-2.5">Device</th>
                  <th className="px-2.5 py-2.5">Bed / Patient</th>
                  <th className="px-2.5 py-2.5">Battery</th>
                  <th className="px-2.5 py-2.5">Signal (RSSI)</th>
                  <th className="px-2.5 py-2.5">Heartbeat</th>
                  <th className="px-2.5 py-2.5">Seq</th>
                  <th className="px-2.5 py-2.5">Firmware</th>
                  <th className="px-4 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]">
                {snapshot.devices.map((dev) => {
                  const isSelected = selectedKey === `dev:${dev.device_id}`;
                  const hbAge = Math.max(
                    0,
                    Math.floor(
                      (serverNowMs - new Date(dev.last_heartbeat).getTime()) /
                        1000
                    )
                  );
                  const status =
                    dev.link_status === "UP"
                      ? "OK"
                      : dev.link_status === "DEGRADED"
                        ? "WARN"
                        : "CRIT";

                  const rssiPct = Math.max(
                    15,
                    Math.min(100, Math.round(((dev.rssi_dbm + 95) / 55) * 100))
                  );

                  return (
                    <tr
                      key={dev.id}
                      onClick={() => onSelectDevice(dev)}
                      className={`cursor-pointer border-l-[3px] border-l-transparent transition ${rowHeight} ${
                        isSelected ? "row-selected" : "hover:bg-[var(--bg-2)]/70"
                      }`}
                    >
                      <td className="px-4 py-1.5">
                        <StatusBadge status={status} />
                      </td>
                      <td className="px-2.5 py-1.5 num text-xs font-semibold text-[var(--text-1)]">
                        {dev.device_id}
                      </td>
                      <td className="px-2.5 py-1.5 text-xs text-[var(--text-2)]">
                        <span className="font-medium text-[var(--text-1)]">
                          {dev.bed_id ? `Bed ${dev.bed_id}` : "Nurse Station"}
                        </span>{" "}
                        {dev.patient_name ? `(${dev.patient_name})` : ""}
                      </td>
                      <td className="px-2.5 py-1.5">
                        <div className="flex items-center gap-2">
                          <div className="h-1.5 w-12 overflow-hidden rounded-full bg-[var(--line)]">
                            <div
                              className={`h-full rounded-full ${
                                dev.battery_pct > 40
                                  ? "bg-[var(--ok-dot)]"
                                  : dev.battery_pct > 20
                                    ? "bg-[var(--warn-dot)]"
                                    : "bg-[var(--crit-dot)]"
                              }`}
                              style={{ width: `${dev.battery_pct}%` }}
                            />
                          </div>
                          <span className="num text-[11px] font-medium text-[var(--text-1)]">
                            {dev.battery_pct}%
                          </span>
                        </div>
                      </td>
                      <td className="px-2.5 py-1.5">
                        <div className="flex items-center gap-2">
                          <div className="h-1.5 w-10 overflow-hidden rounded-full bg-[var(--line)]">
                            <div
                              className="h-full rounded-full bg-[var(--brand)]"
                              style={{ width: `${rssiPct}%` }}
                            />
                          </div>
                          <span className="num text-[11px] text-[var(--text-2)]">
                            {dev.rssi_dbm} dBm
                          </span>
                        </div>
                      </td>
                      <td
                        className="px-2.5 py-1.5 num text-[11px] text-[var(--text-2)]"
                        suppressHydrationWarning
                      >
                        {hbAge}s ago
                      </td>
                      <td className="px-2.5 py-1.5 num text-[11px] font-medium text-[var(--text-1)]">
                        #{dev.last_seq}
                      </td>
                      <td className="px-2.5 py-1.5 num text-[11px] text-[var(--text-3)]">
                        {dev.firmware_version}
                      </td>
                      <td className="px-4 py-1.5 text-right">
                        {dev.device_type === "PATIENT_CONTROLLER" && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setRebindDevice(dev);
                              setTargetBed(dev.bed_id || "102");
                              setTargetPatId(
                                dev.patient_id ? String(dev.patient_id) : ""
                              );
                            }}
                            className="rounded-lg border border-[var(--line-strong)] bg-[var(--bg-2)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-1)] transition hover:bg-[var(--bg-3)]"
                          >
                            Rebind Bed
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* Bottom Band: Verified Hash-Chained Audit Trail */}
      <section className="surface-card flex min-h-0 min-w-0 flex-col overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] px-4 py-3">
          <div className="flex items-center gap-2.5">
            <h2 className="text-sm font-semibold text-[var(--text-1)]">
              Verified Audit Trail
            </h2>
            <StatusBadge
              status={snapshot.chain_intact ? "OK" : "CRIT"}
              label={snapshot.chain_intact ? "Chain Intact" : "Hash Mismatch"}
            />
          </div>
          <span className="num text-[11px] text-[var(--text-3)]">
            {totalEvents} immutable hash-chained events
          </span>
        </div>

        <div
          onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
          className="relative min-h-[180px] flex-1 overflow-x-hidden overflow-y-auto bg-[var(--bg-1)]"
        >
          <div style={{ height: totalEvents * auditRowPx, position: "relative" }}>
            <div
              style={{
                position: "absolute",
                top: startIndex * auditRowPx,
                left: 0,
                right: 0,
              }}
            >
              {visibleEvents.map((ev) => (
                <button
                  type="button"
                  key={ev.seq}
                  onClick={() => onSelectAudit(ev)}
                  style={{ height: auditRowPx }}
                  className={`grid w-full grid-cols-[62px_92px_180px_140px_1fr_115px] items-center gap-2 border-b border-[var(--line)]/70 px-4 text-left num text-[11px] transition ${
                    selectedKey === `audit:${ev.seq}`
                      ? "row-selected"
                      : "hover:bg-[var(--bg-2)]/70"
                  }`}
                >
                  <span className="font-semibold text-[var(--text-1)]">#{ev.seq}</span>
                  <span className="text-[var(--text-3)]" suppressHydrationWarning>
                    {new Date(ev.ts).toLocaleTimeString()}
                  </span>
                  <span className="truncate font-semibold text-[var(--brand)]">
                    {ev.event_type}
                  </span>
                  <span className="truncate text-[var(--text-2)]">
                    {ev.actor} · {ev.entity_type}#{ev.entity_id}
                  </span>
                  <span className="truncate text-[var(--text-2)]">{ev.payload_json}</span>
                  <span className="truncate text-right text-[10px] text-[var(--text-3)]">
                    {ev.row_hash.slice(0, 12)}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {rebindDevice && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4 backdrop-blur-[2px]"
          onClick={() => setRebindDevice(null)}
        >
          <div
            className="w-full max-w-sm rounded-xl border border-[var(--line)] bg-[var(--bg-1)] p-5 shadow-[var(--shadow-pop)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between border-b border-[var(--line)] pb-2.5">
              <span className="text-sm font-semibold text-[var(--text-1)]">
                Rebind {rebindDevice.device_id}
              </span>
              <button
                type="button"
                onClick={() => setRebindDevice(null)}
                className="rounded-lg border border-[var(--line)] p-1 text-[var(--text-2)] hover:text-[var(--text-1)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--text-2)]">
                  Ward 2 Bed
                </label>
                <select
                  value={targetBed}
                  onChange={(e) => setTargetBed(e.target.value)}
                  className="w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg-2)] px-2.5 py-2 num text-[var(--text-1)] outline-none focus:border-[var(--brand)]"
                >
                  {["101", "102", "103", "104", "105", "106", "107", "108"].map(
                    (b) => (
                      <option key={b} value={b}>
                        Bed {b}
                      </option>
                    )
                  )}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--text-2)]">
                  Bind Patient
                </label>
                <select
                  value={targetPatId}
                  onChange={(e) => setTargetPatId(e.target.value)}
                  className="w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg-2)] px-2.5 py-2 text-[var(--text-1)] outline-none focus:border-[var(--brand)]"
                >
                  <option value="">-- Clear Patient Context --</option>
                  {snapshot.patients.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.uhid}){p.fasting_restriction ? " [NPO]" : ""}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setRebindDevice(null)}
                  className="rounded-lg border border-[var(--line)] bg-[var(--bg-2)] px-3 py-1.5 font-medium text-[var(--text-2)] hover:text-[var(--text-1)]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await onRebindBed({
                      device_id: rebindDevice.device_id,
                      bed_id: targetBed,
                      new_patient_id: targetPatId ? Number(targetPatId) : null,
                    });
                    setRebindDevice(null);
                  }}
                  className="rounded-lg bg-[var(--brand)] px-3.5 py-1.5 font-semibold text-[var(--brand-ink)] transition hover:bg-[var(--brand-hover)]"
                >
                  Confirm Rebind
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
