"use client";

import React, { useState } from "react";
import {
  AlertOctagon,
  BellRing,
  CheckCheck,
  CheckCircle2,
  Droplets,
  Mic,
  Radio,
  Repeat,
  ShieldAlert,
  UserCheck,
} from "lucide-react";
import type { AssistanceRequest, Snapshot } from "@/types/saathi";

interface CareBridgeViewProps {
  snapshot: Snapshot;
  busyAction: string | null;
  onAcknowledge: (id: string) => void;
  onResolve: (id: string) => void;
  onCreateRequest: (payload: {
    request_id?: string;
    bed_id: string;
    request_type:
      | "DIRECT_NURSE_CALL"
      | "WATER"
      | "BATHROOM"
      | "POSITION"
      | "DISCOMFORT";
    source: "PHYSICAL_BUTTON" | "VOICE";
    notes?: string;
  }) => void;
  onSafetyCheck: (payload: {
    utterance: string;
    bed_id: string;
    lang: "en" | "hi" | "kn" | "te";
  }) => void;
}

function RequestCard({
  req,
  busyAction,
  onAcknowledge,
  onResolve,
}: {
  req: AssistanceRequest;
  busyAction: string | null;
  onAcknowledge: (id: string) => void;
  onResolve: (id: string) => void;
}) {
  const isFastingWarning =
    req.clinical_warning === "FASTING_RESTRICTION_ACTIVE";
  const isUrgent =
    req.status === "ESCALATED" ||
    req.clinical_warning === "URGENT_HUMAN_BYPASS";

  return (
    <div
      className={`rounded-xl border p-3.5 transition ${
        isUrgent
          ? "border-red-500/60 bg-red-950/30 shadow-[0_0_24px_rgba(239,68,68,0.18)]"
          : isFastingWarning
            ? "border-amber-400/50 bg-amber-950/20"
            : "border-white/10 bg-black/35"
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="rounded bg-white/10 px-2 py-0.5 font-mono text-xs font-bold text-white">
              BED {req.bed_id}
            </span>
            <span className="font-mono text-xs font-semibold text-cyan-300">
              {req.request_type}
            </span>
            {req.retry_count > 0 && (
              <span className="flex items-center gap-1 rounded-full border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-200">
                <Repeat className="h-2.5 w-2.5" />
                {req.retry_count} retries
              </span>
            )}
          </div>
          <div className="mt-1 text-xs text-slate-300">
            {req.patient_name || "Unbound Bed"}{" "}
            <span className="font-mono text-[10px] text-slate-500">
              {req.patient_uhid || ""}
            </span>
          </div>
        </div>

        <span
          className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold ${
            req.assigned_role === "NURSE"
              ? "border-rose-400/50 bg-rose-500/20 text-rose-200"
              : "border-cyan-400/35 bg-cyan-500/15 text-cyan-200"
          }`}
        >
          {req.assigned_role}
        </span>
      </div>

      {/* Clinical Safety Badges */}
      {(isFastingWarning || isUrgent) && (
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {isFastingWarning && (
            <span className="inline-flex items-center gap-1 rounded-md border border-amber-400/50 bg-amber-500/20 px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-200">
              <Droplets className="h-3 w-3" />
              FASTING_RESTRICTION_ACTIVE -&gt; NURSE OVERRIDE
            </span>
          )}
          {isUrgent && (
            <span className="inline-flex items-center gap-1 rounded-md border border-red-500/60 bg-red-500/25 px-2 py-0.5 font-mono text-[10px] font-semibold text-red-100">
              <ShieldAlert className="h-3 w-3" />
              URGENT_HUMAN_BYPASS
            </span>
          )}
        </div>
      )}

      {req.notes && (
        <p className="mt-2 rounded-lg bg-black/35 px-2.5 py-1.5 text-[11px] text-slate-300">
          {req.notes}
        </p>
      )}

      <div className="mt-3 flex items-center justify-between gap-2 border-t border-white/10 pt-2.5">
        <span className="font-mono text-[10px] text-slate-400">
          {req.source} · #{req.id.slice(0, 8)}
        </span>

        {(req.status === "DELIVERED" || req.status === "ESCALATED") && (
          <button
            type="button"
            disabled={Boolean(busyAction)}
            onClick={() => onAcknowledge(req.id)}
            className="flex items-center gap-1 rounded-lg border border-amber-400/50 bg-amber-500/20 px-3 py-1 font-mono text-[11px] font-semibold text-amber-100 transition hover:bg-amber-500/30 disabled:opacity-50"
          >
            <CheckCheck className="h-3.5 w-3.5" />
            <span>Acknowledge (TX ACK)</span>
          </button>
        )}

        {req.status === "ACKNOWLEDGED" && (
          <button
            type="button"
            disabled={Boolean(busyAction)}
            onClick={() => onResolve(req.id)}
            className="flex items-center gap-1 rounded-lg border border-emerald-400/50 bg-emerald-500/20 px-3 py-1 font-mono text-[11px] font-semibold text-emerald-100 transition hover:bg-emerald-500/30 disabled:opacity-50"
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            <span>Resolve</span>
          </button>
        )}

        {req.status === "RESOLVED" && (
          <span className="font-mono text-[10px] text-emerald-400">
            RESOLVED ✓
          </span>
        )}
      </div>
    </div>
  );
}

export default function CareBridgeView({
  snapshot,
  busyAction,
  onAcknowledge,
  onResolve,
  onCreateRequest,
  onSafetyCheck,
}: CareBridgeViewProps) {
  const [bedId, setBedId] = useState("102");
  const [reqType, setReqType] = useState<
    "DIRECT_NURSE_CALL" | "WATER" | "BATHROOM" | "POSITION" | "DISCOMFORT"
  >("WATER");
  const [source, setSource] = useState<"PHYSICAL_BUTTON" | "VOICE">(
    "PHYSICAL_BUTTON"
  );
  const [dedupId, setDedupId] = useState("btn-press-bed102-001");
  const [utterance, setUtterance] = useState(
    "Seene mein dard and breathlessness since 5 minutes"
  );
  const [lang, setLang] = useState<"en" | "hi" | "kn" | "te">("hi");

  const delivered = snapshot.assistance_requests.filter(
    (r) => r.status === "DELIVERED" || r.status === "ESCALATED"
  );
  const acknowledged = snapshot.assistance_requests.filter(
    (r) => r.status === "ACKNOWLEDGED"
  );
  const resolved = snapshot.assistance_requests.filter(
    (r) => r.status === "RESOLVED"
  );

  return (
    <div className="space-y-5">
      {/* Interactive Bedside Button / Dedup + Layer-2 Safety Gate Strip */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="surgical-glass rounded-2xl p-4">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
              <Radio className="h-4 w-4 text-amber-400" />
              <span>Bedside Controller Simulator &amp; Idempotent Dedup</span>
            </h3>
            <span className="font-mono text-[10px] text-slate-400">
              Same req_id increments retry_count
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <select
              value={bedId}
              onChange={(e) => setBedId(e.target.value)}
              className="rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-xs text-slate-100 outline-none"
            >
              <option value="101">Bed 101 (Ramesh)</option>
              <option value="102">Bed 102 (Lakshmi · NPO)</option>
              <option value="103">Bed 103 (Venkatesh)</option>
              <option value="104">Bed 104 (Ananya)</option>
            </select>
            <select
              value={reqType}
              onChange={(e) =>
                setReqType(
                  e.target.value as
                    | "DIRECT_NURSE_CALL"
                    | "WATER"
                    | "BATHROOM"
                    | "POSITION"
                    | "DISCOMFORT"
                )
              }
              className="rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-xs text-slate-100 outline-none"
            >
              <option value="WATER">WATER</option>
              <option value="DIRECT_NURSE_CALL">DIRECT_NURSE_CALL</option>
              <option value="BATHROOM">BATHROOM</option>
              <option value="POSITION">POSITION</option>
              <option value="DISCOMFORT">DISCOMFORT</option>
            </select>
            <select
              value={source}
              onChange={(e) =>
                setSource(e.target.value as "PHYSICAL_BUTTON" | "VOICE")
              }
              className="rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-xs text-slate-100 outline-none"
            >
              <option value="PHYSICAL_BUTTON">PHYSICAL_BUTTON</option>
              <option value="VOICE">VOICE</option>
            </select>
            <input
              type="text"
              value={dedupId}
              onChange={(e) => setDedupId(e.target.value)}
              placeholder="request_id"
              className="rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 font-mono text-xs text-cyan-300 outline-none"
            />
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() =>
                onCreateRequest({
                  request_id: dedupId || undefined,
                  bed_id: bedId,
                  request_type: reqType,
                  source,
                })
              }
              className="rounded-lg border border-amber-400/40 bg-amber-500/15 px-3 py-1.5 font-mono text-xs font-semibold text-amber-200 hover:bg-amber-500/25"
            >
              Fire Request (Test Dedup)
            </button>
            <button
              type="button"
              onClick={() =>
                setDedupId(`btn-${bedId}-${Math.random().toString(36).slice(2, 7)}`)
              }
              className="rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 font-mono text-xs text-slate-300 hover:bg-white/10"
            >
              New UUID
            </button>
          </div>
        </div>

        <div className="surgical-glass rounded-2xl p-4">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
              <Mic className="h-4 w-4 text-red-400" />
              <span>Layer-2 Deterministic Clinical Safety Gate</span>
            </h3>
            <span className="font-mono text-[10px] text-red-300">
              ZERO MEDICAL ADVICE · HUMAN BYPASS
            </span>
          </div>
          <div className="flex flex-col gap-2.5 sm:flex-row">
            <select
              value={lang}
              onChange={(e) =>
                setLang(e.target.value as "en" | "hi" | "kn" | "te")
              }
              className="rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 font-mono text-xs text-slate-100 outline-none"
            >
              <option value="en">EN</option>
              <option value="hi">HI</option>
              <option value="kn">KN</option>
              <option value="te">TE</option>
            </select>
            <input
              type="text"
              value={utterance}
              onChange={(e) => setUtterance(e.target.value)}
              placeholder="Enter patient voice utterance..."
              className="flex-1 rounded-lg border border-white/10 bg-black/40 px-3 py-1.5 text-xs text-slate-100 outline-none"
            />
            <button
              type="button"
              disabled={Boolean(busyAction) || !utterance.trim()}
              onClick={() =>
                onSafetyCheck({ utterance, bed_id: bedId, lang })
              }
              className="rounded-lg border border-red-500/45 bg-red-500/20 px-3.5 py-1.5 font-mono text-xs font-semibold text-red-100 hover:bg-red-500/30"
            >
              Check Intent
            </button>
          </div>
          <p className="mt-2 text-[11px] text-slate-400">
            Detects chest pain, breathlessness, bleeding, or fainting across EN/HI/KN/TE and triggers immediate nurse escalation.
          </p>
        </div>
      </div>

      {/* Strict 3-Step CareBridge Queue Lanes */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Column 1: DELIVERED / ESCALATED */}
        <div className="surgical-glass rounded-2xl p-4">
          <div className="mb-3 flex items-center justify-between border-b border-white/10 pb-2.5">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-amber-200">
              <BellRing className="h-4 w-4 text-amber-400" />
              <span>1. DELIVERED / ESCALATED</span>
            </h3>
            <span className="rounded-full bg-amber-500/20 px-2 py-0.5 font-mono text-xs font-bold text-amber-200">
              {delivered.length}
            </span>
          </div>
          <div className="space-y-3">
            {delivered.length === 0 ? (
              <p className="py-6 text-center font-mono text-xs text-slate-500">
                No unacknowledged bedside calls
              </p>
            ) : (
              delivered.map((r) => (
                <RequestCard
                  key={r.id}
                  req={r}
                  busyAction={busyAction}
                  onAcknowledge={onAcknowledge}
                  onResolve={onResolve}
                />
              ))
            )}
          </div>
        </div>

        {/* Column 2: ACKNOWLEDGED */}
        <div className="surgical-glass rounded-2xl p-4">
          <div className="mb-3 flex items-center justify-between border-b border-white/10 pb-2.5">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-cyan-200">
              <UserCheck className="h-4 w-4 text-cyan-400" />
              <span>2. ACKNOWLEDGED (SERIAL ACK)</span>
            </h3>
            <span className="rounded-full bg-cyan-500/20 px-2 py-0.5 font-mono text-xs font-bold text-cyan-200">
              {acknowledged.length}
            </span>
          </div>
          <div className="space-y-3">
            {acknowledged.length === 0 ? (
              <p className="py-6 text-center font-mono text-xs text-slate-500">
                No requests in progress
              </p>
            ) : (
              acknowledged.map((r) => (
                <RequestCard
                  key={r.id}
                  req={r}
                  busyAction={busyAction}
                  onAcknowledge={onAcknowledge}
                  onResolve={onResolve}
                />
              ))
            )}
          </div>
        </div>

        {/* Column 3: RESOLVED */}
        <div className="surgical-glass rounded-2xl p-4">
          <div className="mb-3 flex items-center justify-between border-b border-white/10 pb-2.5">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-emerald-200">
              <AlertOctagon className="h-4 w-4 text-emerald-400" />
              <span>3. RESOLVED</span>
            </h3>
            <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 font-mono text-xs font-bold text-emerald-200">
              {resolved.length}
            </span>
          </div>
          <div className="space-y-3">
            {resolved.length === 0 ? (
              <p className="py-6 text-center font-mono text-xs text-slate-500">
                Resolved calls appear here
              </p>
            ) : (
              resolved.map((r) => (
                <RequestCard
                  key={r.id}
                  req={r}
                  busyAction={busyAction}
                  onAcknowledge={onAcknowledge}
                  onResolve={onResolve}
                />
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
