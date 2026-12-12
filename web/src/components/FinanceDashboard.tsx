"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  IndianRupee,
  Plus,
  Receipt,
  Users,
} from "lucide-react";
import { makeOpId, saathiServerApi } from "@/lib/api";
import type {
  FinanceSummary,
  SemanticStatus,
  Snapshot,
} from "@/types/saathi";

interface FinanceDashboardProps {
  snapshot: Snapshot;
  financeRevision: number;
  busy: boolean;
  onApplySnapshot: (next: Snapshot) => void;
  onNotice?: (status: SemanticStatus, text: string) => void;
}

function formatInr(amount: number): string {
  return `₹${new Intl.NumberFormat("en-IN").format(Math.round(amount))}`;
}

export default function FinanceDashboard({
  snapshot,
  financeRevision,
  busy,
  onApplySnapshot,
  onNotice,
}: FinanceDashboardProps) {
  const [summary, setSummary] = useState<FinanceSummary | null>(null);
  const [subTab, setSubTab] = useState<"bills" | "salaries">("bills");
  const [expandedBillId, setExpandedBillId] = useState<string | null>(null);
  const [methodByBill, setMethodByBill] = useState<Record<string, string>>({});
  const [showAddCharge, setShowAddCharge] = useState(false);
  const [chargePatientId, setChargePatientId] = useState<number>(
    snapshot.patients[0]?.id || 1
  );
  const [chargeLabel, setChargeLabel] = useState("Follow-up Consultation");
  const [chargeAmount, setChargeAmount] = useState("600");
  const [localBusy, setLocalBusy] = useState(false);

  const loadFinance = useCallback(async () => {
    try {
      const data = await saathiServerApi.getFinanceSummary();
      setSummary(data);
    } catch (err) {
      onNotice?.(
        "WARN",
        err instanceof Error ? err.message : "Failed to load finance ledger"
      );
    }
  }, [onNotice]);

  useEffect(() => {
    loadFinance();
  }, [loadFinance, financeRevision]);

  const handlePayBill = async (billId: string, balanceInr: number) => {
    setLocalBusy(true);
    try {
      const method = methodByBill[billId] || "UPI";
      const res = await saathiServerApi.payBill(billId, {
        amount_inr: balanceInr,
        payment_method: method,
        op_id: makeOpId("billpay"),
      });
      setSummary(res);
      if (res.snapshot) onApplySnapshot(res.snapshot);
      onNotice?.("OK", `Recorded ${formatInr(balanceInr)} via ${method}`);
    } catch (err) {
      onNotice?.(
        "CRIT",
        err instanceof Error ? err.message : "Payment failed"
      );
    } finally {
      setLocalBusy(false);
    }
  };

  const handleAddCharge = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(chargeAmount);
    if (!chargeLabel.trim() || !Number.isFinite(amt) || amt <= 0) return;
    setLocalBusy(true);
    try {
      const res = await saathiServerApi.createBill({
        patient_id: chargePatientId,
        items: [{ label: chargeLabel.trim(), amount_inr: Math.round(amt) }],
        op_id: makeOpId("billadd"),
      });
      setSummary(res);
      if (res.snapshot) onApplySnapshot(res.snapshot);
      setShowAddCharge(false);
      setChargeLabel("Lab Panel Charge");
      onNotice?.("OK", `Added charge ${formatInr(amt)}`);
    } catch (err) {
      onNotice?.(
        "CRIT",
        err instanceof Error ? err.message : "Could not create charge"
      );
    } finally {
      setLocalBusy(false);
    }
  };

  const handlePaySalary = async (salaryId: number, name: string) => {
    setLocalBusy(true);
    try {
      const res = await saathiServerApi.paySalary(salaryId, {
        op_id: makeOpId("salpay"),
      });
      setSummary(res);
      if (res.snapshot) onApplySnapshot(res.snapshot);
      onNotice?.("OK", `Salary disbursed to ${name}`);
    } catch (err) {
      onNotice?.(
        "CRIT",
        err instanceof Error ? err.message : "Salary disbursement failed"
      );
    } finally {
      setLocalBusy(false);
    }
  };

  const handlePayAllPending = async () => {
    setLocalBusy(true);
    try {
      const res = await saathiServerApi.payAllPendingSalaries(makeOpId("salall"));
      setSummary(res);
      if (res.snapshot) onApplySnapshot(res.snapshot);
      onNotice?.("OK", "All pending staff salaries marked PAID");
    } catch (err) {
      onNotice?.(
        "CRIT",
        err instanceof Error ? err.message : "Batch payroll failed"
      );
    } finally {
      setLocalBusy(false);
    }
  };

  const isWorking = busy || localBusy;

  return (
    <div className="animate-fade-up flex w-full flex-col space-y-8">
      {/* Top 4 Editorial Serif KPI Bento Cards */}
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
        <div className="saathi-bento saathi-bento-hover relative overflow-hidden p-5">
          <span className="absolute inset-x-0 top-0 h-1 bg-[var(--brand)]" />
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-2)]">
            Revenue Collected
          </div>
          <div className="saathi-kpi-num mt-2 text-3xl text-[var(--brand)]">
            {summary ? formatInr(summary.total_collected_inr) : "—"}
          </div>
          <div className="mt-1 text-[11px] text-[var(--text-3)]">
            OPD + Ward settlements
          </div>
        </div>

        <div className="saathi-bento saathi-bento-hover relative overflow-hidden p-5">
          <span className="absolute inset-x-0 top-0 h-1 bg-[var(--danger)]" />
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-2)]">
            Pending Patient Bills
          </div>
          <div className="saathi-kpi-num mt-2 text-3xl text-[var(--danger)]">
            {summary ? formatInr(summary.pending_bills_inr) : "—"}
          </div>
          <div className="mt-1 text-[11px] text-[var(--text-3)]">
            Open balances due
          </div>
        </div>

        <div className="saathi-bento saathi-bento-hover relative overflow-hidden p-5">
          <span className="absolute inset-x-0 top-0 h-1 bg-[var(--text-2)]" />
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-2)]">
            Monthly Payroll
          </div>
          <div className="saathi-kpi-num mt-2 text-3xl text-[var(--text-1)]">
            {summary ? formatInr(summary.total_payroll_inr) : "—"}
          </div>
          <div className="mt-1 text-[11px] text-[var(--text-3)]">
            {summary
              ? `${formatInr(summary.pending_payroll_inr)} pending`
              : "Dec 2026"}
          </div>
        </div>

        <div className="saathi-bento saathi-bento-hover relative overflow-hidden p-5">
          <span className="absolute inset-x-0 top-0 h-1 bg-[var(--ok)]" />
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-2)]">
            Net Operating Balance
          </div>
          <div
            className={`saathi-kpi-num mt-2 text-3xl ${
              (summary?.net_balance_inr ?? 0) >= 0
                ? "text-[var(--ok)]"
                : "text-[var(--warn)]"
            }`}
          >
            {summary ? formatInr(summary.net_balance_inr) : "—"}
          </div>
          <div className="mt-1 text-[11px] text-[var(--text-3)]">
            Collected minus paid payroll
          </div>
        </div>
      </div>

      {/* Main Bento Ledger Card */}
      <section className="saathi-bento flex w-full flex-col overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] px-6 py-4">
          <div>
            <h2 className="font-editorial text-xl font-semibold text-[var(--text-1)]">
              Hospital Finance &amp; Payroll
            </h2>
            <p className="text-xs text-[var(--text-2)]">
              Real-time patient billing ledger and staff payroll disbursements
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="saathi-pill-rail inline-flex rounded-full p-1">
              <button
                type="button"
                onClick={() => setSubTab("bills")}
                className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition ${
                  subTab === "bills"
                    ? "bg-[var(--brand)] text-white shadow-sm"
                    : "text-[var(--text-2)] hover:text-[var(--text-1)]"
                }`}
              >
                <Receipt className="h-3.5 w-3.5" />
                <span>Patient Bills &amp; Payments</span>
              </button>
              <button
                type="button"
                onClick={() => setSubTab("salaries")}
                className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition ${
                  subTab === "salaries"
                    ? "bg-[var(--brand)] text-white shadow-sm"
                    : "text-[var(--text-2)] hover:text-[var(--text-1)]"
                }`}
              >
                <Users className="h-3.5 w-3.5" />
                <span>Staff Salaries &amp; Payroll</span>
              </button>
            </div>

            {subTab === "bills" ? (
              <button
                type="button"
                onClick={() => setShowAddCharge((v) => !v)}
                className="saathi-btn-primary inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-xs font-semibold"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Charge</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={isWorking || (summary?.pending_payroll_inr ?? 0) === 0}
                onClick={handlePayAllPending}
                className="saathi-btn-primary inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-xs font-semibold disabled:opacity-50"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>Pay All Pending</span>
              </button>
            )}
          </div>
        </div>

        {showAddCharge && subTab === "bills" && (
          <form
            onSubmit={handleAddCharge}
            className="flex flex-wrap items-end gap-3 border-b border-[var(--line)] bg-[var(--bg-2)] px-5 py-3 text-xs"
          >
            <div>
              <label className="mb-1 block text-[11px] font-medium text-[var(--text-2)]">
                Patient
              </label>
              <select
                value={chargePatientId}
                onChange={(e) => setChargePatientId(Number(e.target.value))}
                className="h-9 rounded-lg border border-[var(--line-strong)] bg-[var(--bg-1)] px-2.5 text-xs text-[var(--text-1)]"
              >
                {snapshot.patients.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.uhid})
                  </option>
                ))}
              </select>
            </div>
            <div className="min-w-[200px] flex-1">
              <label className="mb-1 block text-[11px] font-medium text-[var(--text-2)]">
                Charge Description
              </label>
              <input
                value={chargeLabel}
                onChange={(e) => setChargeLabel(e.target.value)}
                className="h-9 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg-1)] px-3 text-xs text-[var(--text-1)]"
              />
            </div>
            <div className="w-32">
              <label className="mb-1 block text-[11px] font-medium text-[var(--text-2)]">
                Amount (INR)
              </label>
              <input
                type="number"
                min={50}
                value={chargeAmount}
                onChange={(e) => setChargeAmount(e.target.value)}
                className="h-9 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg-1)] px-3 num text-xs text-[var(--text-1)]"
              />
            </div>
            <button
              type="submit"
              disabled={isWorking}
              className="h-9 rounded-full bg-[var(--brand)] px-4 text-xs font-semibold text-[var(--brand-ink)] hover:bg-[var(--brand-hover)] disabled:opacity-50"
            >
              Save Charge
            </button>
          </form>
        )}

        <div className="w-full overflow-x-auto">
          {subTab === "bills" ? (
            <table className="w-full border-collapse text-left text-xs">
              <thead className="sticky top-0 z-10 bg-[var(--bg-2)]">
                <tr className="border-b border-[var(--line)] text-[11px] font-semibold text-[var(--text-2)]">
                  <th className="px-5 py-3">Patient &amp; UHID</th>
                  <th className="px-3 py-3">Visit</th>
                  <th className="px-3 py-3 text-right">Total</th>
                  <th className="px-3 py-3 text-right">Paid</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-3 py-3">Method</th>
                  <th className="px-5 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]">
                {(summary?.bills || []).map((bill) => {
                  const expanded = expandedBillId === bill.id;
                  const statusTone =
                    bill.status === "PAID"
                      ? "border-[var(--ok-border)] bg-[var(--ok-bg)] text-[var(--ok)]"
                      : bill.status === "PARTIAL"
                        ? "border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn)]"
                        : "border-[var(--crit-border)] bg-[var(--crit-bg)] text-[var(--danger)]";
                  return (
                    <React.Fragment key={bill.id}>
                      <tr
                        onClick={() =>
                          setExpandedBillId(expanded ? null : bill.id)
                        }
                        className="cursor-pointer transition hover:bg-[var(--bg-2)]/70"
                      >
                        <td className="px-5 py-4">
                          <div className="flex items-center gap-2 font-semibold text-[var(--text-1)]">
                            {expanded ? (
                              <ChevronDown className="h-3.5 w-3.5 text-[var(--text-3)]" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5 text-[var(--text-3)]" />
                            )}
                            <span>{bill.patient_name}</span>
                          </div>
                          <div className="pl-5 num text-[11px] text-[var(--text-3)]">
                            {bill.uhid} · {bill.items.length} line item(s)
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          <span className="rounded-full border border-[var(--line)] bg-[var(--bg-2)] px-2.5 py-0.5 num text-[10px] font-semibold text-[var(--text-2)]">
                            {bill.visit_type}
                          </span>
                        </td>
                        <td className="px-3 py-3 text-right num font-semibold text-[var(--text-1)]">
                          {formatInr(bill.total_inr)}
                        </td>
                        <td className="px-3 py-3 text-right num font-medium text-[var(--text-2)]">
                          {formatInr(bill.paid_inr)}
                        </td>
                        <td className="px-3 py-3">
                          <span
                            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 num text-[10px] font-semibold ${statusTone}`}
                          >
                            {bill.status}
                          </span>
                        </td>
                        <td
                          className="px-3 py-3"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {bill.status === "PAID" ? (
                            <span className="num text-[11px] font-medium text-[var(--text-2)]">
                              {bill.payment_method}
                            </span>
                          ) : (
                            <select
                              value={methodByBill[bill.id] || "UPI"}
                              onChange={(e) =>
                                setMethodByBill((prev) => ({
                                  ...prev,
                                  [bill.id]: e.target.value,
                                }))
                              }
                              className="h-8 rounded-lg border border-[var(--line-strong)] bg-[var(--bg-1)] px-2 num text-[11px] text-[var(--text-1)]"
                            >
                              <option value="UPI">UPI</option>
                              <option value="CARD">Card</option>
                              <option value="CASH">Cash</option>
                              <option value="INSURANCE">Insurance</option>
                            </select>
                          )}
                        </td>
                        <td
                          className="px-5 py-3 text-right"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {bill.balance_inr > 0 ? (
                            <button
                              type="button"
                              disabled={isWorking}
                              onClick={() =>
                                handlePayBill(bill.id, bill.balance_inr)
                              }
                              className="inline-flex h-8 items-center gap-1 rounded-full bg-[var(--brand)] px-3 text-[11px] font-semibold text-[var(--brand-ink)] transition hover:bg-[var(--brand-hover)] disabled:opacity-50"
                            >
                              <IndianRupee className="h-3 w-3" />
                              <span>
                                Record {formatInr(bill.balance_inr)}
                              </span>
                            </button>
                          ) : (
                            <span className="text-[11px] font-medium text-[var(--ok)]">
                              Settled
                            </span>
                          )}
                        </td>
                      </tr>
                      {expanded && (
                        <tr className="bg-[var(--bg-2)]/60">
                          <td colSpan={7} className="px-10 py-3">
                            <div className="space-y-1.5 rounded-xl border border-[var(--line)] bg-[var(--bg-1)] p-3">
                              {bill.items.map((it, idx) => (
                                <div
                                  key={`${bill.id}-it-${idx}`}
                                  className="flex items-center justify-between text-xs"
                                >
                                  <span className="text-[var(--text-2)]">
                                    {it.label}
                                  </span>
                                  <span className="num font-semibold text-[var(--text-1)]">
                                    {formatInr(it.amount_inr)}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <table className="w-full border-collapse text-left text-xs">
              <thead className="sticky top-0 z-10 bg-[var(--bg-2)]">
                <tr className="border-b border-[var(--line)] text-[11px] font-semibold text-[var(--text-2)]">
                  <th className="px-5 py-3">Staff Member</th>
                  <th className="px-3 py-3">Role &amp; Dept</th>
                  <th className="px-3 py-3">Base + Bonus</th>
                  <th className="px-3 py-3">Pay Period</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Disbursement</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]">
                {(summary?.salaries || []).map((sal) => {
                  const total = sal.base_salary_inr + sal.bonus_inr;
                  const tone =
                    sal.status === "PAID"
                      ? "border-[var(--ok-border)] bg-[var(--ok-bg)] text-[var(--ok)]"
                      : sal.status === "PROCESSING"
                        ? "border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn)]"
                        : "border-[var(--crit-border)] bg-[var(--crit-bg)] text-[var(--danger)]";
                  return (
                    <tr
                      key={sal.id}
                      className="transition hover:bg-[var(--bg-2)]/70"
                    >
                      <td className="px-5 py-3 font-semibold text-[var(--text-1)]">
                        {sal.staff_name}
                      </td>
                      <td className="px-3 py-3 text-[var(--text-2)]">
                        {sal.role} · {sal.department}
                      </td>
                      <td className="px-3 py-3 num font-semibold text-[var(--text-1)]">
                        {formatInr(sal.base_salary_inr)}{" "}
                        <span className="text-[11px] font-normal text-[var(--text-3)]">
                          +{formatInr(sal.bonus_inr)} ({formatInr(total)})
                        </span>
                      </td>
                      <td className="px-3 py-3 num text-[var(--text-2)]">
                        {sal.pay_period}
                      </td>
                      <td className="px-3 py-3">
                        <span
                          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 num text-[10px] font-semibold ${tone}`}
                        >
                          {sal.status}
                        </span>
                      </td>
                      <td className="px-5 py-3 text-right">
                        {sal.status === "PAID" ? (
                          <span className="text-[11px] font-medium text-[var(--ok)]">
                            Paid
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={isWorking}
                            onClick={() =>
                              handlePaySalary(sal.id, sal.staff_name)
                            }
                            className="inline-flex h-8 items-center gap-1 rounded-full bg-[var(--brand)] px-3 text-[11px] font-semibold text-[var(--brand-ink)] transition hover:bg-[var(--brand-hover)] disabled:opacity-50"
                          >
                            <span>Pay Salary</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </div>
  );
}
