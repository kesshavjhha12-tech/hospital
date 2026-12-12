"use client";

import React from "react";
import { X } from "lucide-react";
import type { CrossRoleToast, SemanticStatus } from "@/types/saathi";

function dotColor(sev: SemanticStatus): string {
  switch (sev) {
    case "CRIT":
      return "bg-[var(--crit-dot)]";
    case "WARN":
      return "bg-[var(--warn-dot)]";
    case "OK":
      return "bg-[var(--ok-dot)]";
    case "INFO":
    default:
      return "bg-[var(--info-dot)]";
  }
}

export default function LiveActivityTicker({
  toasts,
  onDismiss,
}: {
  toasts: CrossRoleToast[];
  onDismiss: (id: string) => void;
}) {
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed right-4 top-[68px] z-40 flex w-[340px] max-w-[calc(100vw-2rem)] flex-col gap-2"
    >
      {toasts.slice(0, 2).map((toast) => (
        <div
          key={toast.id}
          className="animate-toast-in pointer-events-auto flex items-start justify-between gap-2.5 rounded-xl border border-[var(--line)] bg-[var(--bg-1)] px-3.5 py-2.5 shadow-[var(--shadow-pop)]"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${dotColor(toast.severity)}`} />
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold text-[var(--text-1)]">
                {toast.title}
              </div>
              <div className="mt-0.5 truncate text-[11px] text-[var(--text-2)]">
                {toast.detail}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onDismiss(toast.id)}
            className="rounded-md p-1 text-[var(--text-3)] transition hover:bg-[var(--bg-2)] hover:text-[var(--text-1)]"
            aria-label="Dismiss notification"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}
