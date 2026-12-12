"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  BellRing,
  CheckCircle2,
  PhoneForwarded,
  RefreshCw,
  ShieldCheck,
  UserCheck,
} from "lucide-react";
import { makeOpId, saathiServerApi } from "@/lib/api";
import StatusBadge from "@/components/StatusBadge";
import type {
  ReceptionistSession,
  SemanticStatus,
  Snapshot,
} from "@/types/saathi";

export default function ReceptionistPanel({
  snapshot,
  receptionistRevision,
  busy,
  onApplySnapshot,
  onNotice,
}: {
  snapshot: Snapshot;
  receptionistRevision: number;
  busy: boolean;
  onApplySnapshot: (next: Snapshot) => void;
  onNotice?: (status: SemanticStatus, text: string) => void;
}) {
  const [sessions, setSessions] = useState<ReceptionistSession[]>([]);
  const [loading, setLoading] = useState(false);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);
  const [followUpPatientId, setFollowUpPatientId] = useState<number>(
    snapshot.patients[0]?.id || 1
  );

  const loadSessions = useCallback(async () => {
    setLoading(true);
    try {
      const res = await saathiServerApi.getReceptionistSessions();
      setSessions(res.sessions || []);
    } catch (err) {
      onNotice?.(
        "WARN",
        err instanceof Error
          ? err.message
          : "Failed to load receptionist sessions"
      );
    } finally {
      setLoading(false);
    }
  }, [onNotice]);

  useEffect(() => {
    loadSessions();
  }, [loadSessions, receptionistRevision]);

  const handleAcceptHandoff = async (sessionId: string) => {
    setActionBusyId(sessionId);
    try {
      const res = await saathiServerApi.acceptReceptionistHandoff(sessionId, {
        actor: "ADMIN_OPS",
        op_id: makeOpId("handoff"),
      });
      if (res.snapshot) onApplySnapshot(res.snapshot);
      onNotice?.("OK", `Accepted human handoff for ${sessionId}`);
      await loadSessions();
    } catch (err) {
      onNotice?.(
        "CRIT",
        err instanceof Error ? err.message : "Failed to accept handoff"
      );
    } finally {
      setActionBusyId(null);
    }
  };

  const handleTriggerFollowUp = async (interval: "48h" | "7d") => {
    setActionBusyId(`fu-${interval}`);
    try {
      const res = await saathiServerApi.triggerFollowUp({
        patient_id: followUpPatientId,
        interval,
        op_id: makeOpId("followup"),
      });
      if (res.snapshot) onApplySnapshot(res.snapshot);
      onNotice?.(
        "OK",
        `Scheduled ${interval} post-discharge check-in (${res.session_id})`
      );
      await loadSessions();
    } catch (err) {
      onNotice?.(
        "CRIT",
        err instanceof Error ? err.message : "Failed to schedule follow-up"
      );
    } finally {
      setActionBusyId(null);
    }
  };

  const handoffQueue = sessions.filter((s) => s.handoff_required);

  return (
    <div className="space-y-4">
      {/* Header + Post-discharge follow-up control bar */}
      <div className="surface-card flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <div className="flex items-center gap-2">
            <PhoneForwarded className="h-4 w-4 text-[var(--brand)]" />
            <h2 className="font-serif text-lg font-bold text-[var(--text-1)]">
              Live AI Receptionist & Human Handoffs
            </h2>
            <StatusBadge
              status={handoffQueue.some((h) => !h.handoff_accepted) ? "WARN" : "OK"}
              label={`${handoffQueue.filter((h) => !h.handoff_accepted).length} Pending Handoffs`}
            />
          </div>
          <p className="mt-1 text-xs text-[var(--text-2)]">
            Masked PII sessions, AI vs Deterministic Safety Gate boundary badges,
            extracted booking JSON, tool trace, and post-discharge check-ins.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={followUpPatientId}
            onChange={(e) => setFollowUpPatientId(Number(e.target.value))}
            className="h-8 rounded-lg border border-[var(--line-strong)] bg-[var(--bg-2)] px-2.5 text-xs text-[var(--text-1)]"
          >
            {snapshot.patients.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.uhid})
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={busy || actionBusyId === "fu-48h"}
            onClick={() => handleTriggerFollowUp("48h")}
            className="h-8 rounded-full border border-[var(--brand)] bg-[var(--brand-soft)] px-3 text-xs font-semibold text-[var(--brand)] transition hover:bg-[var(--brand)] hover:text-white disabled:opacity-50"
          >
            + 48h Follow-Up
          </button>
          <button
            type="button"
            disabled={busy || actionBusyId === "fu-7d"}
            onClick={() => handleTriggerFollowUp("7d")}
            className="h-8 rounded-full border border-[var(--line-strong)] bg-[var(--bg-2)] px-3 text-xs font-semibold text-[var(--text-1)] transition hover:bg-[var(--bg-3)] disabled:opacity-50"
          >
            + 7d Follow-Up
          </button>
          <button
            type="button"
            onClick={loadSessions}
            className="inline-flex h-8 items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--bg-1)] px-3 text-xs font-semibold text-[var(--text-2)] hover:text-[var(--text-1)]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Highlighted Human Handoff Queue */}
      {handoffQueue.length > 0 && (
        <div className="surface-card p-4">
          <div className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-[var(--danger)]">
            <BellRing className="h-4 w-4" />
            <span>Human Coordinator Handoff Queue</span>
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {handoffQueue.map((sess) => (
              <div
                key={sess.id}
                className={`rounded-xl border p-3.5 ${
                  sess.handoff_accepted
                    ? "border-[var(--line)] bg-[var(--bg-2)]"
                    : "border-[var(--danger)] bg-[var(--crit-soft)]"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="num text-xs font-bold text-[var(--text-1)]">
                        {sess.id}
                      </span>
                      <span className="text-xs font-semibold text-[var(--text-1)]">
                        {sess.patient_name}
                      </span>
                      <span className="num text-[11px] text-[var(--text-3)]">
                        {sess.masked_phone}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-[var(--text-2)]">
                      {sess.summary}
                    </p>
                  </div>
                  <StatusBadge
                    status={sess.handoff_accepted ? "OK" : "CRIT"}
                    label={sess.handoff_accepted ? "ACCEPTED" : sess.state}
                  />
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--bg-1)] px-2.5 py-0.5 text-[10px] font-semibold text-[var(--text-2)]">
                    <ShieldCheck className="h-3 w-3 text-[var(--brand)]" />
                    <span>{sess.boundary}</span>
                  </span>

                  {sess.handoff_accepted ? (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--ok-ink)]">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>Handled by {sess.accepted_by || "Staff"}</span>
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={busy || actionBusyId === sess.id}
                      onClick={() => handleAcceptHandoff(sess.id)}
                      className="inline-flex items-center gap-1.5 rounded-full bg-[var(--brand)] px-3.5 py-1 text-xs font-semibold text-white hover:bg-[var(--brand-hover)] disabled:opacity-50"
                    >
                      <UserCheck className="h-3.5 w-3.5" />
                      <span>Accept Handoff</span>
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Full Receptionist Sessions Ledger */}
      <div className="surface-card overflow-hidden">
        <div className="border-b border-[var(--line)] bg-[var(--bg-2)] px-4 py-2.5 text-xs font-semibold text-[var(--text-1)]">
          All Receptionist & Automated Follow-Up Sessions ({sessions.length})
        </div>
        <div className="divide-y divide-[var(--line)]">
          {sessions.map((sess) => (
            <div key={sess.id} className="p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="num rounded bg-[var(--bg-2)] px-2 py-0.5 text-[11px] font-semibold text-[var(--text-1)]">
                    {sess.id}
                  </span>
                  <span className="text-sm font-semibold text-[var(--text-1)]">
                    {sess.patient_name}
                  </span>
                  <span className="num text-xs text-[var(--text-3)]">
                    {sess.masked_phone}
                  </span>
                  <span className="rounded-full border border-[var(--line)] bg-[var(--bg-2)] px-2 py-0.5 text-[10px] font-semibold text-[var(--text-2)]">
                    {sess.lang}
                  </span>
                  {sess.follow_up_interval && (
                    <StatusBadge
                      status="INFO"
                      label={`Post-Discharge ${sess.follow_up_interval}`}
                    />
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${
                      sess.boundary === "DETERMINISTIC_GATE"
                        ? "bg-[var(--brand-soft)] text-[var(--brand)]"
                        : "bg-[var(--info-soft)] text-[var(--info-ink)]"
                    }`}
                  >
                    {sess.boundary === "DETERMINISTIC_GATE"
                      ? "Deterministic Safety Gate"
                      : "AI NL Engine"}
                  </span>
                  <StatusBadge
                    status={
                      sess.state === "URGENT_HANDOFF"
                        ? "CRIT"
                        : sess.state === "NEEDS_HUMAN"
                          ? "WARN"
                          : sess.state === "CONFIRMED"
                            ? "OK"
                            : "INFO"
                    }
                    label={sess.state}
                  />
                </div>
              </div>

              <p className="mt-2 text-xs text-[var(--text-2)]">{sess.summary}</p>

              <div className="mt-3 grid grid-cols-1 gap-2.5 md:grid-cols-2">
                <div className="rounded-xl border border-[var(--line)] bg-[var(--bg-0)] p-2.5">
                  <div className="text-[10px] font-semibold uppercase text-[var(--text-3)]">
                    Extracted Structured JSON
                  </div>
                  <pre className="mt-1 overflow-x-auto num text-[11px] text-[var(--text-1)]">
                    {JSON.stringify(sess.extracted || {}, null, 2)}
                  </pre>
                </div>
                <div className="rounded-xl border border-[var(--line)] bg-[var(--bg-0)] p-2.5">
                  <div className="text-[10px] font-semibold uppercase text-[var(--text-3)]">
                    Tool-Call Audit Trace
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {(sess.tool_trace || []).map((step, idx) => (
                      <span
                        key={`${sess.id}-t-${idx}`}
                        className="num rounded-md border border-[var(--line)] bg-[var(--bg-2)] px-2 py-0.5 text-[11px] text-[var(--text-2)]"
                      >
                        {idx + 1}. {step}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          ))}
          {sessions.length === 0 && (
            <div className="p-6 text-center text-xs text-[var(--text-3)]">
              No receptionist sessions recorded yet.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
