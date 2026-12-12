"use client";

import React from "react";
import StatusBadge from "@/components/StatusBadge";
import type { EvalReport, Snapshot } from "@/types/saathi";

interface BottomBarProps {
  snapshot: Snapshot;
  evalReport: EvalReport | null;
  clockOffsetMs: number;
  nowMs: number;
  wsStatus: "UP" | "DEGRADED" | "DOWN";
  heldCount: number;
  compactDensity: boolean;
  onApplyHeld: () => void;
  onOpenEvals: () => void;
  onOpenShortcuts?: () => void;
}

export default function BottomBar({
  snapshot,
  evalReport,
  clockOffsetMs,
  nowMs,
  wsStatus,
  heldCount,
  compactDensity,
  onApplyHeld,
  onOpenEvals,
  onOpenShortcuts,
}: BottomBarProps) {
  const serverAdjustedDate = new Date(nowMs + clockOffsetMs);
  const clockStr = serverAdjustedDate.toTimeString().slice(0, 8);
  const offsetWarn = Math.abs(clockOffsetMs) > 2000;

  const evalLabel =
    evalReport?.status === "COMPLETED"
      ? `Evals ${evalReport.passed}/${evalReport.total}`
      : "Evals: Not Run";

  return (
    <footer className="flex h-[28px] w-full items-center justify-between overflow-hidden border-t border-[var(--line)] bg-[var(--bg-1)] px-4 num text-[11px] text-[var(--text-2)]">
      {/* Left: Live WS Status + Synced Server Clock + Offset */}
      <div className="flex items-center gap-3 truncate">
        <span className="inline-flex items-center gap-1.5">
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              wsStatus === "UP" ? "bg-[var(--ok-dot)]" : "bg-[var(--warn-dot)]"
            }`}
          />
          <span>
            WS{" "}
            <strong
              className={
                wsStatus === "UP" ? "text-[var(--ok)]" : "text-[var(--warn)]"
              }
            >
              {wsStatus}
            </strong>
          </span>
        </span>

        <span className="text-[var(--line)]">|</span>

        <span className="flex items-center gap-1.5">
          <span className="text-[var(--text-3)]">Clock</span>
          <span className="font-semibold text-[var(--text-1)]" suppressHydrationWarning>
            {clockStr}
          </span>
          <span
            suppressHydrationWarning
            className={offsetWarn ? "font-semibold text-[var(--warn)]" : "text-[var(--text-3)]"}
          >
            ({clockOffsetMs >= 0 ? "+" : ""}
            {Math.round(clockOffsetMs)} ms)
          </span>
        </span>

        {heldCount > 0 && (
          <button
            type="button"
            onClick={onApplyHeld}
            className="rounded-full border border-[var(--warn-border)] bg-[var(--warn-bg)] px-2.5 py-0 text-[10px] font-semibold text-[var(--warn)]"
          >
            {heldCount} held · Space to apply
          </button>
        )}
      </div>

      {/* Right: seq # + Evals Pill + Shortcuts (?) */}
      <div className="flex shrink-0 items-center gap-2.5">
        <span>
          seq <strong className="text-[var(--text-1)]">#{snapshot.latest_seq}</strong>
        </span>

        <span className="hidden lg:inline text-[var(--text-3)]">
          {compactDensity ? "32px" : "48px"}
        </span>

        <button
          type="button"
          onClick={onOpenEvals}
          className={`rounded-full border px-2.5 py-0 text-[10px] font-medium transition ${
            evalReport?.status === "COMPLETED"
              ? "border-[var(--ok-border)] bg-[var(--ok-bg)] text-[var(--ok)]"
              : "border-[var(--line)] bg-[var(--bg-2)] text-[var(--text-2)] hover:text-[var(--text-1)]"
          }`}
          title="Open Operational Evidence & Benchmarks (Shift+E)"
        >
          {evalLabel}
        </button>

        <StatusBadge
          status={snapshot.chain_intact ? "OK" : "CRIT"}
          label={snapshot.chain_intact ? "Chain Intact" : "Chain Mismatch"}
        />

        {onOpenShortcuts && (
          <button
            type="button"
            onClick={onOpenShortcuts}
            className="rounded-full border border-[var(--line)] bg-[var(--bg-2)] px-2 py-0 text-[10px] font-medium text-[var(--text-2)] hover:text-[var(--text-1)]"
          >
            Shortcuts (?)
          </button>
        )}
      </div>
    </footer>
  );
}
