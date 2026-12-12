"use client";

import React from "react";
import dynamic from "next/dynamic";
import StatusBadge from "@/components/StatusBadge";
import { useTheme } from "@/lib/theme-context";
import type {
  AssistanceRequest,
  SemanticStatus,
  Snapshot,
  SparkEvent,
} from "@/types/saathi";

const SaathiAgentStage = dynamic(
  () => import("@/components/SaathiAgentStage"),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-[340px] items-center justify-center rounded-xl border border-[var(--line)] bg-[var(--bg-0)] num text-xs text-[var(--text-3)]">
        Initializing 3D Spatial Twin...
      </div>
    ),
  }
);

interface CareBridgePanelProps {
  snapshot: Snapshot;
  nowMs: number;
  clockOffsetMs: number;
  compactDensity: boolean;
  selectedRequest: AssistanceRequest | null;
  selectedNodeKey: string | null;
  activeSpark: SparkEvent | null;
  analyser: AnalyserNode | null;
  micActive: boolean;
  detectedLang?: string | null;
  replanStats?: { moved: number; total: number } | null;
  filterQuery: string;
  filterInputRef: React.RefObject<HTMLInputElement>;
  onFilterChange: (q: string) => void;
  onSelectRequest: (req: AssistanceRequest) => void;
  onSelectNode: (nodeId: string) => void;
  onAck: (id: string) => void;
  onResolve: (id: string) => void;
}

function formatSlaTimer(createdIso: string, serverNowMs: number): string {
  const diffSec = Math.max(
    0,
    Math.floor((serverNowMs - new Date(createdIso).getTime()) / 1000)
  );
  const mm = String(Math.floor(diffSec / 60)).padStart(2, "0");
  const ss = String(diffSec % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}

function getReqStatus(req: AssistanceRequest): SemanticStatus {
  if (
    req.status === "ESCALATED" ||
    req.clinical_warning === "FASTING_RESTRICTION_ACTIVE"
  ) {
    return "CRIT";
  }
  if (req.status === "DELIVERED") return "WARN";
  if (req.status === "ACKNOWLEDGED") return "INFO";
  return "OK";
}

function rowTint(sev: SemanticStatus): string {
  switch (sev) {
    case "CRIT":
      return "row-tint-crit";
    case "WARN":
      return "row-tint-warn";
    case "INFO":
      return "row-tint-info";
    case "OK":
    default:
      return "row-tint-ok";
  }
}

function friendlyRequestLabel(reqType: string): string {
  switch (reqType) {
    case "WATER":
      return "Water";
    case "DIRECT_NURSE_CALL":
      return "Direct Nurse Call";
    case "BATHROOM":
      return "Bathroom";
    case "POSITION":
      return "Position Adjust";
    case "DISCOMFORT":
      return "Discomfort";
    default:
      return reqType;
  }
}

function ThreePipLifecycle({ req }: { req: AssistanceRequest }) {
  const acked = req.status === "ACKNOWLEDGED" || req.status === "RESOLVED";
  const resolved = req.status === "RESOLVED";
  const stepText = resolved
    ? "Resolved"
    : acked
      ? "Acknowledged"
      : "Delivered";

  return (
    <div
      className="inline-flex flex-col gap-1"
      title={`DELIVERED: ${new Date(req.created_at).toLocaleTimeString()} | ACKNOWLEDGED: ${
        req.acked_at ? new Date(req.acked_at).toLocaleTimeString() : "pending"
      } | RESOLVED: ${
        req.resolved_at ? new Date(req.resolved_at).toLocaleTimeString() : "pending"
      }`}
    >
      <div className="flex items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--bg-1)] px-2 py-1">
        <span className="h-1.5 w-4 rounded-full bg-[var(--warn-dot)]" />
        <span
          className={`h-1.5 w-4 rounded-full ${acked ? "bg-[var(--info-dot)]" : "bg-[var(--line)]"}`}
        />
        <span
          className={`h-1.5 w-4 rounded-full ${resolved ? "bg-[var(--ok-dot)]" : "bg-[var(--line)]"}`}
        />
        <span className="ml-1 text-[10px] font-semibold text-[var(--text-1)]">
          {stepText}
        </span>
      </div>
    </div>
  );
}

export default function CareBridgePanel({
  snapshot,
  nowMs,
  clockOffsetMs,
  compactDensity,
  selectedRequest,
  selectedNodeKey,
  activeSpark,
  analyser,
  micActive,
  detectedLang,
  replanStats,
  filterQuery,
  filterInputRef,
  onFilterChange,
  onSelectRequest,
  onSelectNode,
  onAck,
  onResolve,
}: CareBridgePanelProps) {
  const { theme } = useTheme();
  const serverNowMs = nowMs + clockOffsetMs;
  const rowHeight = compactDensity ? "h-[32px]" : "h-[48px]";
  const q = filterQuery.trim().toLowerCase();

  const visibleRequests = snapshot.assistance_requests.filter(
    (r) =>
      !q ||
      r.bed_id.toLowerCase().includes(q) ||
      (r.patient_name || "").toLowerCase().includes(q) ||
      r.request_type.toLowerCase().includes(q) ||
      r.routed_reason.toLowerCase().includes(q)
  );

  return (
    <div className="grid h-full min-w-0 grid-cols-1 gap-4 overflow-hidden lg:grid-cols-12">
      {/* Left 7-col Request Table */}
      <section className="surface-card flex min-h-0 min-w-0 flex-col overflow-hidden lg:col-span-7">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] px-4 py-3">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-[var(--text-1)]">
                Assistance Queue
              </h2>
              <span className="rounded-full border border-[var(--line)] bg-[var(--bg-2)] px-2 py-0.5 num text-[10px] font-semibold text-[var(--text-2)]">
                {
                  visibleRequests.filter(
                    (r) => r.status === "DELIVERED" || r.status === "ESCALATED"
                  ).length
                }{" "}
                Open
              </span>
            </div>
            <p className="mt-0.5 text-xs text-[var(--text-2)]">
              Track every patient bedside request from delivery to resolution
            </p>
          </div>
          <input
            ref={filterInputRef}
            value={filterQuery}
            onChange={(e) => onFilterChange(e.target.value)}
            placeholder="/ Filter bed, NPO, type..."
            className="h-8 w-48 rounded-lg border border-[var(--line-strong)] bg-[var(--bg-2)] px-2.5 text-xs text-[var(--text-1)] placeholder:text-[var(--text-3)] outline-none focus:border-[var(--brand)] focus:bg-[var(--bg-1)]"
          />
        </div>

        <div className="flex-1 overflow-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="sticky top-0 z-10 bg-[var(--bg-2)]">
              <tr className="border-b border-[var(--line)] text-[11px] font-semibold text-[var(--text-2)]">
                <th className="px-4 py-2.5">Status</th>
                <th className="px-2.5 py-2.5">Bed</th>
                <th className="px-2.5 py-2.5">Request</th>
                <th className="px-2.5 py-2.5">Safety &amp; Routing</th>
                <th className="px-2.5 py-2.5">Progress</th>
                <th className="px-2.5 py-2.5">SLA</th>
                <th className="px-4 py-2.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--line)]">
              {visibleRequests.map((req) => {
                const sev = getReqStatus(req);
                const isSelected = selectedRequest?.id === req.id;

                return (
                  <tr
                    key={`${req.id}-${req.status}-${req.retry_count}`}
                    onClick={() => onSelectRequest(req)}
                    className={`animate-row-enter cursor-pointer border-l-[3px] border-l-transparent transition ${rowHeight} ${rowTint(
                      sev
                    )} ${isSelected ? "row-selected" : "hover:bg-[var(--bg-2)]/70"}`}
                  >
                    <td className="px-4 py-2">
                      <StatusBadge status={sev} label={req.status} />
                    </td>
                    <td className="px-2.5 py-2">
                      <span className="inline-flex items-center rounded-md border border-[var(--line)] bg-[var(--bg-1)] px-2 py-0.5 num text-xs font-semibold text-[var(--text-1)]">
                        Bed {req.bed_id}
                      </span>
                    </td>
                    <td className="px-2.5 py-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-medium text-[var(--text-1)]">
                          {friendlyRequestLabel(req.request_type)}
                        </span>
                        {req.retry_count > 0 && (
                          <span className="rounded-full border border-[var(--warn-border)] bg-[var(--warn-bg)] px-1.5 py-0.2 num text-[10px] font-semibold text-[var(--warn)]">
                            x{req.retry_count + 1}
                          </span>
                        )}
                        {req.received_late && (
                          <span className="rounded-full border border-[var(--info-border)] bg-[var(--info-bg)] px-1.5 py-0.2 num text-[10px] font-semibold text-[var(--info)]">
                            received_late
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[var(--text-3)]">
                        {req.patient_name || "Unbound"} · {req.source}
                      </div>
                    </td>
                    <td className="px-2.5 py-2">
                      {req.routed_reason === "NURSE NPO" ? (
                        <span className="inline-flex items-center rounded-full border border-[var(--crit-border)] bg-[var(--crit-bg)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--crit)]">
                          Nurse Only · Fasting
                        </span>
                      ) : (
                        <span
                          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                            req.routed_reason.includes("URGENT")
                              ? "border-[var(--crit-border)] bg-[var(--crit-bg)] text-[var(--crit)]"
                              : req.assigned_role === "NURSE"
                                ? "border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn)]"
                                : "border-[var(--line)] bg-[var(--bg-1)] text-[var(--text-2)]"
                          }`}
                        >
                          {req.routed_reason}
                        </span>
                      )}
                    </td>
                    <td className="px-2.5 py-2">
                      <ThreePipLifecycle req={req} />
                    </td>
                    <td
                      className="px-2.5 py-2 num text-xs font-semibold text-[var(--text-1)]"
                      suppressHydrationWarning
                    >
                      {req.status === "RESOLVED"
                        ? "Done"
                        : formatSlaTimer(req.created_at, serverNowMs)}
                    </td>
                    <td className="px-4 py-2 text-right">
                      {(req.status === "DELIVERED" ||
                        req.status === "ESCALATED") && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onAck(req.id);
                          }}
                          className="rounded-lg bg-[var(--brand)] px-3 py-1.5 text-[11px] font-semibold text-[var(--brand-ink)] transition hover:bg-[var(--brand-hover)]"
                        >
                          Acknowledge
                        </button>
                      )}
                      {req.status === "ACKNOWLEDGED" && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onResolve(req.id);
                          }}
                          className="rounded-lg border border-[var(--ok-border)] bg-[var(--ok-bg)] px-3 py-1.5 text-[11px] font-semibold text-[var(--ok)] transition hover:opacity-90"
                        >
                          Mark Resolved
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

      {/* Right 5-col Pane: 3D Spatial Ward Twin (h-[340px]) + Selected Request Timeline */}
      <div className="grid min-h-0 min-w-0 grid-rows-[auto_1fr] gap-4 overflow-hidden lg:col-span-5">
        <section className="surface-card p-3">
          <SaathiAgentStage
            snapshot={snapshot}
            layout="twin"
            selectedEntityKey={selectedNodeKey}
            activeSpark={activeSpark}
            analyser={analyser}
            micActive={micActive}
            detectedLang={detectedLang}
            replanStats={replanStats}
            themeMode={theme}
            onSelectNode={onSelectNode}
          />
        </section>

        <section className="surface-card flex min-h-[240px] flex-col overflow-hidden p-4">
          <div className="mb-3 flex items-center justify-between border-b border-[var(--line)] pb-2.5">
            <div>
              <h3 className="text-sm font-semibold text-[var(--text-1)]">
                Selected Bed Timeline
              </h3>
              <p className="text-[11px] text-[var(--text-2)]">
                Verified bedside delivery and staff acknowledgment log
              </p>
            </div>
            {selectedRequest && (
              <span className="rounded-full border border-[var(--line)] bg-[var(--bg-2)] px-2.5 py-0.5 num text-[10px] font-medium text-[var(--text-2)]">
                Bed {selectedRequest.bed_id} · #{selectedRequest.id.slice(0, 8)}
              </span>
            )}
          </div>

          {selectedRequest ? (
            <div className="space-y-3 overflow-y-auto text-xs">
              <div className="flex items-center justify-between rounded-xl border border-[var(--line)] bg-[var(--bg-0)] px-3.5 py-2.5">
                <div>
                  <div className="font-semibold text-[var(--text-1)]">
                    {selectedRequest.patient_name || "Unbound Bed"} ·{" "}
                    {friendlyRequestLabel(selectedRequest.request_type)}
                  </div>
                  <div className="mt-0.5 num text-[11px] text-[var(--text-2)]">
                    {selectedRequest.routed_reason === "NURSE NPO"
                      ? "Nurse Only · Fasting (NURSE NPO)"
                      : `Routed: ${selectedRequest.routed_reason}`}{" "}
                    · Lang: {(selectedRequest.patient_lang || "en").toUpperCase()}
                  </div>
                </div>
                <StatusBadge
                  status={getReqStatus(selectedRequest)}
                  label={selectedRequest.status}
                />
              </div>

              <div className="space-y-2 rounded-xl border border-[var(--line)] bg-[var(--bg-1)] p-3.5 num text-[11px]">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-2 text-[var(--text-2)]">
                    <span className="h-2 w-2 rounded-full bg-[var(--warn-dot)]" />
                    1. Delivered ({selectedRequest.source})
                  </span>
                  <span className="font-medium text-[var(--text-1)]" suppressHydrationWarning>
                    {new Date(selectedRequest.created_at).toLocaleTimeString()}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-2 text-[var(--text-2)]">
                    <span
                      className={`h-2 w-2 rounded-full ${
                        selectedRequest.acked_at ? "bg-[var(--info-dot)]" : "bg-[var(--line)]"
                      }`}
                    />
                    2. Acknowledged{" "}
                    {selectedRequest.ack_origin
                      ? `(${selectedRequest.ack_origin})`
                      : ""}
                  </span>
                  <span className="font-medium text-[var(--text-1)]" suppressHydrationWarning>
                    {selectedRequest.acked_at
                      ? new Date(selectedRequest.acked_at).toLocaleTimeString()
                      : "Pending"}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-2 text-[var(--text-2)]">
                    <span
                      className={`h-2 w-2 rounded-full ${
                        selectedRequest.resolved_at ? "bg-[var(--ok-dot)]" : "bg-[var(--line)]"
                      }`}
                    />
                    3. Resolved
                  </span>
                  <span className="font-medium text-[var(--text-1)]" suppressHydrationWarning>
                    {selectedRequest.resolved_at
                      ? new Date(selectedRequest.resolved_at).toLocaleTimeString()
                      : "Pending"}
                  </span>
                </div>
              </div>

              {selectedRequest.clinical_warning && (
                <div className="rounded-xl border border-[var(--crit-border)] bg-[var(--crit-bg)] px-3 py-2 text-[11px] font-medium text-[var(--crit)]">
                  {selectedRequest.clinical_warning}: Fasting patient water request routed strictly to Nurse.
                </div>
              )}
            </div>
          ) : (
            <div className="flex flex-1 items-center justify-center text-xs text-[var(--text-3)]">
              Select any bedside request row or 3D bed plinth to inspect timeline.
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
