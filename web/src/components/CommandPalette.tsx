"use client";

import React, { useEffect, useState } from "react";
import { X } from "lucide-react";

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  commands: { id: string; label: string; hint: string; action: () => void }[];
}

export function CommandPalette({ open, onClose, commands }: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIdx(0);
    }
  }, [open]);

  if (!open) return null;

  const filtered = commands.filter(
    (c) =>
      c.label.toLowerCase().includes(query.toLowerCase()) ||
      c.hint.toLowerCase().includes(query.toLowerCase())
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/35 pt-20 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-xl border border-[var(--line)] bg-[var(--bg-1)] shadow-[var(--shadow-pop)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="border-b border-[var(--line)] p-3">
          <input
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActiveIdx((i) => Math.min(filtered.length - 1, i + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActiveIdx((i) => Math.max(0, i - 1));
              } else if (e.key === "Enter" && filtered[activeIdx]) {
                e.preventDefault();
                filtered[activeIdx].action();
                onClose();
              } else if (e.key === "Escape") {
                onClose();
              }
            }}
            placeholder="Type a command (switch view, simulate, triage, toggle density)..."
            className="w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg-2)] px-3 py-2 text-xs text-[var(--text-1)] placeholder:text-[var(--text-3)] outline-none focus:border-[var(--brand)] focus:bg-[var(--bg-1)]"
          />
        </div>
        <div className="max-h-72 overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <div className="p-4 text-center text-xs text-[var(--text-3)]">
              No matching commands
            </div>
          ) : (
            filtered.map((cmd, idx) => (
              <button
                key={cmd.id}
                type="button"
                onClick={() => {
                  cmd.action();
                  onClose();
                }}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs transition ${
                  idx === activeIdx
                    ? "bg-[var(--brand-soft)] font-medium text-[var(--brand)]"
                    : "text-[var(--text-2)] hover:bg-[var(--bg-2)] hover:text-[var(--text-1)]"
                }`}
              >
                <span>{cmd.label}</span>
                <span className="num text-[10px] text-[var(--text-3)]">
                  {cmd.hint}
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

export function ShortcutSheet({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  if (!open) return null;
  const rows = [
    ["1 / 2 / 3", "Switch Appointments / Bedside Care / Devices"],
    ["Ctrl + K", "Open Command Palette"],
    ["/", "Focus filter / search input"],
    ["J / K", "Move selection down / up"],
    ["Enter / Esc", "Open / close 380px Inspector"],
    ["A", "Acknowledge selected CareBridge request"],
    ["R", "Resolve selected request (requires ACKNOWLEDGED)"],
    ["N", "Route selected request to NURSE"],
    ["E", "Escalate selected request to CRIT"],
    ["X", "Dismiss selected row with required reason"],
    ["Space", "Apply held list updates immediately"],
    ["D", "Toggle compact 32px / 48px row density"],
    ["Ctrl + Shift + K", "Arm Kill-AI / Local Mode popover"],
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-xl border border-[var(--line)] bg-[var(--bg-1)] p-5 shadow-[var(--shadow-pop)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between border-b border-[var(--line)] pb-2.5">
          <span className="text-sm font-semibold text-[var(--text-1)]">
            Keyboard Triage Shortcuts
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[var(--line)] p-1 text-[var(--text-2)] hover:text-[var(--text-1)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
        <div className="space-y-1.5">
          {rows.map(([key, desc]) => (
            <div
              key={key}
              className="flex items-center justify-between border-b border-[var(--line)]/60 py-1.5 text-xs"
            >
              <span className="text-[var(--text-2)]">{desc}</span>
              <kbd className="rounded-md border border-[var(--line)] bg-[var(--bg-2)] px-2 py-0.5 num text-[10px] font-semibold text-[var(--text-1)]">
                {key}
              </kbd>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function DismissModal({
  targetLabel,
  onCancel,
  onConfirm,
}: {
  targetLabel: string | null;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = useState("Verified with ward nurse desk");
  if (!targetLabel) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4 backdrop-blur-[2px]"
      onClick={onCancel}
    >
      <div
        className="w-full max-w-sm rounded-xl border border-[var(--line)] bg-[var(--bg-1)] p-5 shadow-[var(--shadow-pop)]"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="text-sm font-semibold text-[var(--text-1)]">
          Dismiss {targetLabel}
        </h3>
        <p className="mt-1 text-xs text-[var(--text-2)]">
          Reason is persisted to the hash-chained audit log.
        </p>
        <input
          autoFocus
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          className="mt-3 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg-2)] px-3 py-2 text-xs text-[var(--text-1)] outline-none focus:border-[var(--brand)] focus:bg-[var(--bg-1)]"
        />
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-[var(--line)] bg-[var(--bg-2)] px-3 py-1.5 text-xs font-medium text-[var(--text-2)] hover:text-[var(--text-1)]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!reason.trim()}
            onClick={() => onConfirm(reason.trim())}
            className="rounded-lg bg-[var(--brand)] px-3.5 py-1.5 text-xs font-semibold text-[var(--brand-ink)] hover:bg-[var(--brand-hover)] disabled:opacity-40"
          >
            Confirm Dismiss
          </button>
        </div>
      </div>
    </div>
  );
}
