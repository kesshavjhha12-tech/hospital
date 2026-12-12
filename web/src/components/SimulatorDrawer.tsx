"use client";

import React, { useState } from "react";
import { X } from "lucide-react";
import type { Snapshot } from "@/types/saathi";

interface SimulatorDrawerProps {
  open: boolean;
  snapshot: Snapshot;
  busy: boolean;
  onClose: () => void;
  onSimBed102Water: () => void;
  onSimGatewayAck: () => void;
  onSimUsbPull: (pulled: boolean) => void;
  onSimBacklogFlush: () => void;
  onSimDoctorDelay: () => void;
  onSimCancelSnipe: () => void;
  onSimLabReady: () => void;
  onVoiceIntent: (payload: {
    utterance: string;
    lang: "en" | "hi" | "kn" | "te";
    bed_id: string;
    simulate_cloud_error?: boolean;
  }) => void;
  onReset: () => void;
}

export default function SimulatorDrawer({
  open,
  snapshot,
  busy,
  onClose,
  onSimBed102Water,
  onSimGatewayAck,
  onSimUsbPull,
  onSimBacklogFlush,
  onSimDoctorDelay,
  onSimCancelSnipe,
  onSimLabReady,
  onVoiceIntent,
  onReset,
}: SimulatorDrawerProps) {
  const [utterance, setUtterance] = useState(
    "Doctor, mera slot reschedule karo — traffic jam"
  );
  const [lang, setLang] = useState<"en" | "hi" | "kn" | "te">("hi");
  const [bedId, setBedId] = useState("104");

  if (!open) return null;

  const usbDown = snapshot.links.USB === "DOWN";

  return (
    <div className="border-b border-[var(--line)] bg-[var(--bg-1)] px-4 py-3 shadow-[var(--shadow-card)]">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold text-[var(--text-1)]">
          Hardware &amp; Scenario Simulator
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onReset}
            className="rounded-lg border border-[var(--line)] bg-[var(--bg-0)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-2)] hover:text-[var(--text-1)]"
          >
            Reset Baseline
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[var(--line)] bg-[var(--bg-0)] p-1 text-[var(--text-2)] hover:text-[var(--text-1)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="mt-2.5 grid grid-cols-1 gap-2.5 lg:grid-cols-3">
        <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--bg-0)] p-2.5">
          <span className="w-full text-[11px] font-semibold text-[var(--text-2)]">
            CareBridge &amp; ESP32 Gateway
          </span>
          <button
            type="button"
            disabled={busy}
            onClick={onSimBed102Water}
            className="rounded-lg border border-[var(--warn-border)] bg-[var(--warn-bg)] px-2.5 py-1 text-[11px] font-medium text-[var(--warn)]"
          >
            Bed 102 Fasting Water
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onSimGatewayAck}
            className="rounded-lg border border-[var(--ok-border)] bg-[var(--ok-bg)] px-2.5 py-1 text-[11px] font-medium text-[var(--ok)]"
          >
            Gateway Physical ACK
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onSimUsbPull(!usbDown)}
            className="rounded-lg border border-[var(--crit-border)] bg-[var(--crit-bg)] px-2.5 py-1 text-[11px] font-medium text-[var(--crit)]"
          >
            {usbDown ? "Reconnect USB" : "Simulate USB Pull"}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onSimBacklogFlush}
            className="rounded-lg border border-[var(--info-border)] bg-[var(--info-bg)] px-2.5 py-1 text-[11px] font-medium text-[var(--info)]"
          >
            Backlog Flush (Late)
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--bg-0)] p-2.5">
          <span className="w-full text-[11px] font-semibold text-[var(--text-2)]">
            OneVisit OPD Engine
          </span>
          <button
            type="button"
            disabled={busy}
            onClick={onSimDoctorDelay}
            className="rounded-lg border border-[var(--warn-border)] bg-[var(--warn-bg)] px-2.5 py-1 text-[11px] font-medium text-[var(--warn)]"
          >
            Doctor +20m Delay
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onSimCancelSnipe}
            className="rounded-lg border border-[var(--ok-border)] bg-[var(--ok-bg)] px-2.5 py-1 text-[11px] font-medium text-[var(--ok)]"
          >
            Cancel -&gt; Waitlist Sniper
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onSimLabReady}
            className="rounded-lg border border-[var(--info-border)] bg-[var(--info-bg)] px-2.5 py-1 text-[11px] font-medium text-[var(--info)]"
          >
            Lab Report Ready
          </button>
        </div>

        <div className="flex flex-col gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--bg-0)] p-2.5">
          <span className="text-[11px] font-semibold text-[var(--text-2)]">
            Voice Intent (EN/HI/KN/TE) &amp; Circuit Breaker
          </span>
          <div className="flex gap-1.5">
            <select
              value={lang}
              onChange={(e) =>
                setLang(e.target.value as "en" | "hi" | "kn" | "te")
              }
              className="rounded-lg border border-[var(--line-strong)] bg-[var(--bg-1)] px-2 py-1 num text-[11px] text-[var(--text-1)] outline-none"
            >
              <option value="en">EN</option>
              <option value="hi">HI</option>
              <option value="kn">KN</option>
              <option value="te">TE</option>
            </select>
            <select
              value={bedId}
              onChange={(e) => setBedId(e.target.value)}
              className="rounded-lg border border-[var(--line-strong)] bg-[var(--bg-1)] px-2 py-1 num text-[11px] text-[var(--text-1)] outline-none"
            >
              <option value="104">B104</option>
              <option value="102">B102</option>
            </select>
            <input
              value={utterance}
              onChange={(e) => setUtterance(e.target.value)}
              className="min-w-0 flex-1 rounded-lg border border-[var(--line-strong)] bg-[var(--bg-1)] px-2.5 py-1 text-[11px] text-[var(--text-1)] outline-none focus:border-[var(--brand)]"
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => onVoiceIntent({ utterance, lang, bed_id: bedId })}
              className="rounded-lg bg-[var(--brand)] px-2.5 py-1 text-[11px] font-semibold text-[var(--brand-ink)] hover:bg-[var(--brand-hover)]"
            >
              Send Utterance
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                onVoiceIntent({
                  utterance: "Seene mein dard and breathlessness",
                  lang: "hi",
                  bed_id: "104",
                })
              }
              className="rounded-lg border border-[var(--crit-border)] bg-[var(--crit-bg)] px-2.5 py-1 text-[11px] font-medium text-[var(--crit)]"
            >
              Chest Pain Bypass
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                onVoiceIntent({
                  utterance: "cloud timeout",
                  lang: "en",
                  bed_id: "104",
                  simulate_cloud_error: true,
                })
              }
              className="rounded-lg border border-[var(--warn-border)] bg-[var(--warn-bg)] px-2.5 py-1 text-[11px] font-medium text-[var(--warn)]"
            >
              Inject Cloud Error (3x Trips AI)
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
