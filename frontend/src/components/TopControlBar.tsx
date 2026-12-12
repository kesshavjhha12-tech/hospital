"use client";

import React from "react";
import {
  Activity,
  AlertTriangle,
  Clock,
  Cpu,
  Droplets,
  FlaskConical,
  Mic,
  MicOff,
  PowerOff,
  RotateCcw,
  ShieldAlert,
  Wifi,
  Zap,
} from "lucide-react";
import type { Snapshot } from "@/types/saathi";

interface TopControlBarProps {
  snapshot: Snapshot;
  wsConnected: boolean;
  micActive: boolean;
  busyAction: string | null;
  onToggleMic: () => void;
  onToggleKillAi: () => void;
  onResetDemo: () => void;
  onSimDoctorDelay: () => void;
  onSimCancelSnipe: () => void;
  onSimLabReady: () => void;
  onSimBed102Water: () => void;
  onSimUrgentVoice: () => void;
}

export default function TopControlBar({
  snapshot,
  wsConnected,
  micActive,
  busyAction,
  onToggleMic,
  onToggleKillAi,
  onResetDemo,
  onSimDoctorDelay,
  onSimCancelSnipe,
  onSimLabReady,
  onSimBed102Water,
  onSimUrgentVoice,
}: TopControlBarProps) {
  const modeConfig = {
    LISTENING: {
      label: "LISTENING",
      pill: "border-cyan-400/40 bg-cyan-500/15 text-cyan-300",
      dot: "bg-cyan-400",
    },
    REPLANNING: {
      label: "REPLANNING",
      pill: "border-teal-400/50 bg-teal-500/15 text-teal-200",
      dot: "bg-amber-400",
    },
    CAREBRIDGE_ALERT: {
      label: "CAREBRIDGE ALERT",
      pill: "border-amber-400/50 bg-amber-500/15 text-amber-200",
      dot: "bg-amber-400",
    },
    URGENT_OR_KILL_AI: {
      label: snapshot.kill_ai_mode ? "KILL-AI / LOCAL MODE" : "URGENT HUMAN BYPASS",
      pill: "border-red-500/60 bg-red-500/20 text-red-200",
      dot: "bg-red-500",
    },
  }[snapshot.system_mode];

  return (
    <header className="space-y-3">
      {/* Primary Command Header */}
      <div className="surgical-glass flex flex-wrap items-center justify-between gap-4 rounded-2xl px-5 py-3.5 shadow-2xl">
        <div className="flex items-center gap-4">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-cyan-400/30 bg-cyan-500/10 text-cyan-300 shadow-inner">
            <Activity className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-lg font-bold tracking-tight text-white">
                SAATHI
              </h1>
              <span className="rounded border border-cyan-400/25 bg-cyan-500/10 px-2 py-0.5 font-mono text-[10px] font-semibold tracking-widest text-cyan-300">
                CODERED 2026
              </span>
              <span className="hidden rounded border border-white/10 bg-white/5 px-2 py-0.5 font-mono text-[10px] text-slate-300 sm:inline-block">
                BLR-NORTH-01 · EN / HI / KN / TE
              </span>
            </div>
            <p className="text-xs text-slate-400">
              India-First Voice Hospital Coordination · OneVisit OPD + CareBridge Ward Twin
            </p>
          </div>
        </div>

        {/* Live Status & Controls */}
        <div className="flex flex-wrap items-center gap-2.5">
          {/* System Mode Pill */}
          <div
            className={`flex items-center gap-2 rounded-full border px-3 py-1.5 font-mono text-xs font-semibold ${modeConfig.pill}`}
          >
            <span className={`h-2 w-2 animate-ping rounded-full ${modeConfig.dot}`} />
            <span>{modeConfig.label}</span>
          </div>

          {/* WebSocket Link */}
          <div
            className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1.5 font-mono text-[11px] ${
              wsConnected
                ? "border-emerald-400/30 bg-emerald-500/10 text-emerald-300"
                : "border-amber-400/30 bg-amber-500/10 text-amber-300"
            }`}
          >
            <Wifi className="h-3.5 w-3.5" />
            <span>{wsConnected ? "WS LIVE" : "POLLING"}</span>
          </div>

          {/* Serial Mode */}
          <div className="flex items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-2.5 py-1.5 font-mono text-[11px] text-slate-300">
            <Cpu className="h-3.5 w-3.5 text-cyan-400" />
            <span>
              {snapshot.serial_mode === "HARDWARE"
                ? `ESP32 ${snapshot.serial_port}`
                : "SIM SERIAL"}
            </span>
          </div>

          {/* Mic Reactivity Toggle */}
          <button
            type="button"
            onClick={onToggleMic}
            className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
              micActive
                ? "border-cyan-400/50 bg-cyan-500/20 text-cyan-200"
                : "border-white/10 bg-white/5 text-slate-300 hover:border-white/25 hover:bg-white/10"
            }`}
            title="Modulate 3D Neural Orb with live microphone audio"
          >
            {micActive ? <Mic className="h-3.5 w-3.5" /> : <MicOff className="h-3.5 w-3.5" />}
            <span>{micActive ? "Mic Live" : "Voice Reactive"}</span>
          </button>

          {/* Kill-AI / Cloud Outage Simulator Toggle */}
          <button
            type="button"
            disabled={busyAction === "kill_ai"}
            onClick={onToggleKillAi}
            className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 font-mono text-xs font-semibold transition ${
              snapshot.kill_ai_mode
                ? "border-red-500 bg-red-500/25 text-red-100 shadow-[0_0_20px_rgba(239,68,68,0.35)]"
                : "border-red-500/35 bg-red-500/10 text-red-300 hover:bg-red-500/20"
            }`}
          >
            <PowerOff className="h-3.5 w-3.5" />
            <span>{snapshot.kill_ai_mode ? "RESTORE AI" : "KILL-AI / OUTAGE"}</span>
          </button>

          {/* Reset Demo */}
          <button
            type="button"
            disabled={busyAction === "reset"}
            onClick={onResetDemo}
            className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs text-slate-300 transition hover:border-white/25 hover:bg-white/10"
            title="Reset demo state to baseline seed"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Reset</span>
          </button>
        </div>
      </div>

      {/* Live Simulation Strip */}
      <div className="surgical-glass flex flex-wrap items-center justify-between gap-2 rounded-xl px-4 py-2.5">
        <div className="flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          <Zap className="h-3.5 w-3.5 text-amber-400" />
          <span>Live Event Simulator</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={Boolean(busyAction)}
            onClick={onSimDoctorDelay}
            className="flex items-center gap-1.5 rounded-lg border border-amber-400/30 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-200 transition hover:bg-amber-500/20 disabled:opacity-50"
          >
            <Clock className="h-3.5 w-3.5" />
            <span>Simulate Doctor +20m Delay</span>
          </button>

          <button
            type="button"
            disabled={Boolean(busyAction)}
            onClick={onSimCancelSnipe}
            className="flex items-center gap-1.5 rounded-lg border border-teal-400/30 bg-teal-500/10 px-3 py-1.5 text-xs font-medium text-teal-200 transition hover:bg-teal-500/20 disabled:opacity-50"
          >
            <Activity className="h-3.5 w-3.5" />
            <span>Simulate Slot Cancellation -&gt; Waitlist Sniper</span>
          </button>

          <button
            type="button"
            disabled={Boolean(busyAction)}
            onClick={onSimLabReady}
            className="flex items-center gap-1.5 rounded-lg border border-cyan-400/30 bg-cyan-500/10 px-3 py-1.5 text-xs font-medium text-cyan-200 transition hover:bg-cyan-500/20 disabled:opacity-50"
          >
            <FlaskConical className="h-3.5 w-3.5" />
            <span>Simulate Lab Report Ready</span>
          </button>

          <button
            type="button"
            disabled={Boolean(busyAction)}
            onClick={onSimBed102Water}
            className="flex items-center gap-1.5 rounded-lg border border-orange-400/35 bg-orange-500/15 px-3 py-1.5 text-xs font-medium text-orange-200 transition hover:bg-orange-500/25 disabled:opacity-50"
          >
            <Droplets className="h-3.5 w-3.5" />
            <span>Simulate Bed 102 Fasting Water Press</span>
          </button>

          <button
            type="button"
            disabled={Boolean(busyAction)}
            onClick={onSimUrgentVoice}
            className="flex items-center gap-1.5 rounded-lg border border-red-500/40 bg-red-500/15 px-3 py-1.5 text-xs font-medium text-red-200 transition hover:bg-red-500/25 disabled:opacity-50"
          >
            <ShieldAlert className="h-3.5 w-3.5" />
            <span>Test Layer-2 Chest Pain Bypass</span>
          </button>
        </div>
      </div>

      {/* Latest Live Event Telemetry Banner */}
      {snapshot.last_event && (
        <div
          className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-2 text-xs backdrop-blur-md ${
            snapshot.last_event.severity === "URGENT"
              ? "border-red-500/40 bg-red-950/35 text-red-200"
              : snapshot.last_event.severity === "ALERT"
                ? "border-amber-500/40 bg-amber-950/30 text-amber-200"
                : snapshot.last_event.severity === "REPLAN"
                  ? "border-teal-500/40 bg-teal-950/30 text-teal-200"
                  : "border-cyan-500/30 bg-cyan-950/25 text-cyan-200"
          }`}
        >
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span className="font-mono text-[11px] font-semibold uppercase">
              [{snapshot.last_event.event_type}]
            </span>
            <span>{snapshot.last_event.message}</span>
          </div>
          <span className="hidden font-mono text-[10px] opacity-75 sm:inline">
            {snapshot.last_event.source_node} -&gt; {snapshot.last_event.target_node}
          </span>
        </div>
      )}
    </header>
  );
}
