"use client";

import React from "react";
import { X } from "lucide-react";
import StatusBadge from "@/components/StatusBadge";
import type { EvalReport } from "@/types/saathi";

interface EvalEvidenceModalProps {
  open: boolean;
  report: EvalReport | null;
  onClose: () => void;
  onRefresh: () => void;
}

export default function EvalEvidenceModal({
  open,
  report,
  onClose,
  onRefresh,
}: EvalEvidenceModalProps) {
  if (!open) return null;

  return (
    <div
      className="saathi-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="saathi-modal-shell animate-fade-up flex max-h-[85vh] w-full max-w-4xl flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[var(--line)] bg-[var(--bg-2)] px-6 py-4">
          <div className="flex items-center gap-2.5">
            <span className="font-editorial text-lg font-semibold text-[var(--text-1)]">
              SAATHI Operational Evidence &amp; Baseline Benchmarks (Shift+E)
            </span>
            {report?.status === "COMPLETED" ? (
              <StatusBadge
                status={report.critical_gate_passed ? "OK" : "CRIT"}
                label={`${report.passed}/${report.total} PASS`}
              />
            ) : (
              <StatusBadge status="WARN" label="NOT RUN YET" />
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onRefresh}
              className="rounded-full border border-[var(--line-strong)] bg-[var(--bg-1)] px-3.5 py-1.5 text-xs font-semibold text-[var(--text-2)] transition hover:text-[var(--text-1)]"
            >
              Refresh
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-full border border-[var(--line)] bg-[var(--bg-1)] p-1.5 text-[var(--text-2)] transition hover:text-[var(--text-1)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto bg-[var(--bg-0)] p-5 text-xs">
          {!report || report.status !== "COMPLETED" ? (
            <div className="space-y-2.5 rounded-xl border border-[var(--line)] bg-[var(--bg-1)] p-4">
              <StatusBadge status="WARN" label="NOT_RUN_YET" />
              <p className="text-[var(--text-2)]">
                {report?.message ||
                  "No evaluation artifact found at /server/evals/latest_report.json."}
              </p>
              <div className="rounded-lg border border-[var(--line)] bg-[var(--bg-2)] px-3 py-2 num text-[11px] text-[var(--text-1)]">
                cd server &amp;&amp; .\.venv\Scripts\python.exe evals/eval_runner.py
              </div>
            </div>
          ) : (
            <>
              <div className="overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--bg-1)]">
                <div className="flex items-center justify-between border-b border-[var(--line)] px-4 py-2.5">
                  <span className="text-xs font-semibold text-[var(--text-1)]">
                    55-Scenario Suite Breakdown
                  </span>
                  <span className="num text-[10px] text-[var(--text-3)]">
                    Generated:{" "}
                    {report.generated_at
                      ? new Date(report.generated_at).toLocaleString()
                      : "—"}
                  </span>
                </div>
                <table className="w-full border-collapse text-left">
                  <thead className="bg-[var(--bg-2)]">
                    <tr className="border-b border-[var(--line)] text-[11px] font-semibold text-[var(--text-2)]">
                      <th className="px-4 py-2">Category</th>
                      <th className="px-4 py-2">Passed</th>
                      <th className="px-4 py-2">Total</th>
                      <th className="px-4 py-2">Gate</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--line)]">
                    {(report.categories || []).map((cat) => (
                      <tr key={cat.name} className="h-[36px]">
                        <td className="px-4 py-1.5 font-medium text-[var(--text-1)]">
                          {cat.name}
                        </td>
                        <td className="px-4 py-1.5 num text-[var(--text-1)]">
                          {cat.passed}
                        </td>
                        <td className="px-4 py-1.5 num text-[var(--text-2)]">
                          {cat.total}
                        </td>
                        <td className="px-4 py-1.5">
                          <StatusBadge
                            status={cat.passed === cat.total ? "OK" : "CRIT"}
                            label={cat.passed === cat.total ? "PASS" : "FAIL"}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--bg-1)]">
                <div className="border-b border-[var(--line)] px-4 py-2.5 text-xs font-semibold text-[var(--text-1)]">
                  Head-to-Head Baseline Comparison (60-Patient Disruption Workload)
                </div>
                <table className="w-full border-collapse text-left">
                  <thead className="bg-[var(--bg-2)]">
                    <tr className="border-b border-[var(--line)] text-[11px] font-semibold text-[var(--text-2)]">
                      <th className="px-4 py-2">Strategy</th>
                      <th className="px-4 py-2">Avoidable Visits</th>
                      <th className="px-4 py-2">Median Wait</th>
                      <th className="px-4 py-2">P95 Wait</th>
                      <th className="px-4 py-2">Doctor Idle %</th>
                      <th className="px-4 py-2">Fairness / Snipe</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--line)]">
                    {(report.benchmarks || []).map((row) => (
                      <tr
                        key={row.strategy}
                        className={`h-[38px] ${
                          row.strategy.includes("SAATHI") ? "row-tint-ok" : ""
                        }`}
                      >
                        <td className="px-4 py-1.5 font-semibold text-[var(--text-1)]">
                          {row.strategy}
                        </td>
                        <td className="px-4 py-1.5 num text-[var(--text-1)]">
                          {row.avoidable_visits}
                        </td>
                        <td className="px-4 py-1.5 num text-[var(--text-1)]">
                          {row.median_wait_mins.toFixed(1)} min
                        </td>
                        <td className="px-4 py-1.5 num text-[var(--text-2)]">
                          {row.p95_wait_mins.toFixed(1)} min
                        </td>
                        <td className="px-4 py-1.5 num text-[var(--text-2)]">
                          {row.doctor_idle_pct.toFixed(1)}%
                        </td>
                        <td className="px-4 py-1.5 num text-[var(--text-1)]">
                          {row.fairness_score.toFixed(0)}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="rounded-xl border border-[var(--line)] bg-[var(--bg-1)] p-3.5 text-[11px] text-[var(--text-2)]">
                <span className="font-semibold text-[var(--text-1)]">
                  Scope &amp; Limitations:{" "}
                </span>
                {report.limitations}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
