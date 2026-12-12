"use client";

import React from "react";
import { AlertCircle, AlertTriangle, Check, Info } from "lucide-react";
import type { SemanticStatus } from "@/types/saathi";

const CONFIG: Record<
  SemanticStatus,
  {
    color: string;
    dot: string;
    border: string;
    bg: string;
    Icon: React.ComponentType<{ className?: string }>;
  }
> = {
  CRIT: {
    color: "text-[var(--crit)]",
    dot: "bg-[var(--crit-dot)]",
    border: "border-[var(--crit-border)]",
    bg: "bg-[var(--crit-bg)]",
    Icon: AlertCircle,
  },
  WARN: {
    color: "text-[var(--warn)]",
    dot: "bg-[var(--warn-dot)]",
    border: "border-[var(--warn-border)]",
    bg: "bg-[var(--warn-bg)]",
    Icon: AlertTriangle,
  },
  OK: {
    color: "text-[var(--ok)]",
    dot: "bg-[var(--ok-dot)]",
    border: "border-[var(--ok-border)]",
    bg: "bg-[var(--ok-bg)]",
    Icon: Check,
  },
  INFO: {
    color: "text-[var(--info)]",
    dot: "bg-[var(--info-dot)]",
    border: "border-[var(--info-border)]",
    bg: "bg-[var(--info-bg)]",
    Icon: Info,
  },
};

const DEFAULT_LABELS: Record<SemanticStatus, string> = {
  CRIT: "Urgent",
  WARN: "Attention",
  OK: "Done",
  INFO: "Active",
};

export default function StatusBadge({
  status,
  label,
}: {
  status: SemanticStatus;
  label?: string;
}) {
  const { color, dot, border, bg, Icon } = CONFIG[status];
  const resolvedLabel = label ?? DEFAULT_LABELS[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${color} ${border} ${bg}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
      <Icon className="h-3 w-3 shrink-0" />
      <span className="num font-semibold uppercase tracking-wide text-[10px]">
        {status}
      </span>
      <span className="font-medium text-[var(--text-1)]">· {resolvedLabel}</span>
    </span>
  );
}
