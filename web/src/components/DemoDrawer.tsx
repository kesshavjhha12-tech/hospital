"use client";

import React, { useState } from "react";
import { X } from "lucide-react";
import StatusBadge from "@/components/StatusBadge";
import type { Snapshot } from "@/types/saathi";

interface DemoDrawerProps {
  open: boolean;
  snapshot: Snapshot;
  busy: boolean;
  onClose: () => void;
  onResetStage: () => void;
  onStep2Bed102Water: () => void;
  onStep3GatewayAck: () => void;
  onStep4OneVisit: (kind: "delay" | "lab" | "snipe") => void;
  onStep7UsbFault: (action: "disconnect" | "reconnect") => void;
  onStep8VerifyAudit: () => Promise<{
    chain_intact: boolean;
    verified_count: number;
    min_seq: number;
    max_seq: number;
  }>;
  onTriggerEmergency?: () => void;
}

export default function DemoDrawer({
  open,
  snapshot,
  busy,
  onClose,
  onResetStage,
  onStep2Bed102Water,
  onStep3GatewayAck,
  onStep4OneVisit,
  onStep7UsbFault,
  onStep8VerifyAudit,
  onTriggerEmergency,
}: DemoDrawerProps) {
  const [auditResult, setAuditResult] = useState<{
    chain_intact: boolean;
    verified_count: number;
    min_seq: number;
    max_seq: number;
  } | null>(null);

  if (!open) return null;

  const usbDown = snapshot.links.USB === "DOWN";

  return (
    <section
      aria-label="Stage Demo Runner"
      className="border-b border-[var(--line)] bg-[var(--bg-2)] px-4 py-3"
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-[var(--text-1)]">
            Stage Demo Runner (Ctrl+Shift+D)
          </span>
          {auditResult && (
            <StatusBadge
              status={auditResult.chain_intact ? "OK" : "CRIT"}
              label={
                auditResult.chain_intact
                  ? `Chain Intact · seq ${auditResult.min_seq}-${auditResult.max_seq} (${auditResult.verified_count})`
                  : "Chain Tampered"
              }
            />
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg border border-[var(--line)] bg-[var(--bg-1)] p-1 text-[var(--text-2)] hover:text-[var(--text-1)]"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          disabled={busy}
          onClick={onResetStage}
          className="h-8 rounded-lg border border-[var(--line-strong)] bg-[var(--bg-1)] px-3 text-[11px] font-semibold text-[var(--text-1)] hover:bg-[var(--bg-0)]"
        >
          1. Reset Stage (Relative now())
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onStep2Bed102Water}
          className="h-8 rounded-lg border border-[var(--warn-border)] bg-[var(--warn-bg)] px-3 text-[11px] font-semibold text-[var(--warn)]"
        >
          2. Bed 102 Fasting Water (PC_01)
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onStep3GatewayAck}
          className="h-8 rounded-lg border border-[var(--ok-border)] bg-[var(--ok-bg)] px-3 text-[11px] font-semibold text-[var(--ok)]"
        >
          3. Gateway Physical ACK
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => onStep4OneVisit("delay")}
          className="h-8 rounded-lg border border-[var(--warn-border)] bg-[var(--warn-bg)] px-3 text-[11px] font-medium text-[var(--warn)]"
        >
          4a. Doctor +20m Delay
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => onStep4OneVisit("lab")}
          className="h-8 rounded-lg border border-[var(--info-border)] bg-[var(--info-bg)] px-3 text-[11px] font-medium text-[var(--info)]"
        >
          4b. Lab Boomerang
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => onStep4OneVisit("snipe")}
          className="h-8 rounded-lg border border-[var(--ok-border)] bg-[var(--ok-bg)] px-3 text-[11px] font-medium text-[var(--ok)]"
        >
          4c. Cancel -&gt; Waitlist Sniper
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => onStep7UsbFault(usbDown ? "reconnect" : "disconnect")}
          className="h-8 rounded-lg border border-[var(--crit-border)] bg-[var(--crit-bg)] px-3 text-[11px] font-semibold text-[var(--crit)]"
        >
          {usbDown
            ? "7b. Reconnect USB & Flush Late"
            : "7a. Disconnect USB & Buffer 2"}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            const res = await onStep8VerifyAudit();
            setAuditResult(res);
          }}
          className="h-8 rounded-lg bg-[var(--brand)] px-3 text-[11px] font-semibold text-[var(--brand-ink)] hover:bg-[var(--brand-hover)]"
        >
          8. Verify Audit Hash Chain
        </button>
        {onTriggerEmergency && (
          <button
            type="button"
            disabled={busy}
            onClick={onTriggerEmergency}
            className="h-8 rounded-lg border border-[var(--crit-border)] bg-[var(--crit-bg)] px-3 text-[11px] font-semibold text-[var(--crit)]"
          >
            + Emergency Arrival
          </button>
        )}
      </div>
    </section>
  );
}
