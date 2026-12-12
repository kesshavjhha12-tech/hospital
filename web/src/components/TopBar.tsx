"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Activity,
  Award,
  ExternalLink,
  LogOut,
  Mic,
  MicOff,
  Moon,
  Siren,
  Sliders,
  Sparkles,
  Sun,
  Volume2,
  VolumeX,
} from "lucide-react";
import SaathiLogo from "@/components/SaathiLogo";
import { useAuth } from "@/lib/auth-context";
import { useTheme } from "@/lib/theme-context";
import type { LinkHealth, Snapshot, UserRole } from "@/types/saathi";

export type ViewTab =
  | "appointments"
  | "assistance"
  | "devices"
  | "receptionist"
  | "finance"
  | "inventory";

interface TopBarProps {
  snapshot: Snapshot;
  activeTab: ViewTab;
  soundEnabled: boolean;
  micActive: boolean;
  simOpen: boolean;
  voiceOpen: boolean;
  killPopoverOpen: boolean;
  pendingHandoffs?: number;
  capabilities?: {
    telephony: boolean;
    whatsapp: boolean;
    remote_review: boolean;
    browser_voice: boolean;
    cloud_provider: string;
    sarvam_enabled?: boolean;
    gemini_enabled?: boolean;
  } | null;
  onChangeTab: (tab: ViewTab) => void;
  onToggleSound: () => void;
  onToggleMic: () => void;
  onToggleSim: () => void;
  onToggleVoice: () => void;
  onToggleKillPopover: (open: boolean) => void;
  onSetCloudAi: (enabled: boolean) => void;
  onOpenPalette: () => void;
  onOpenShortcuts: () => void;
  onOpenEmergency?: () => void;
  onOpenEvals?: () => void;
  onOpenDemo?: () => void;
}

const ROLE_SWITCH_PILLS: {
  id: string;
  label: string;
  role: UserRole;
  accountId: string;
}[] = [
  { id: "OPS-01", label: "Admin", role: "ADMIN", accountId: "OPS-01" },
  { id: "DOC-01", label: "Doctor", role: "DOCTOR", accountId: "DOC-01" },
  { id: "NUR-02", label: "Nurse", role: "NURSE", accountId: "NUR-02" },
  {
    id: "UH-2088",
    label: "Patient (Home)",
    role: "PATIENT",
    accountId: "UH-2088",
  },
  {
    id: "UH-2041",
    label: "Patient (Bed 102)",
    role: "PATIENT",
    accountId: "UH-2041",
  },
  { id: "FIN-01", label: "Finance", role: "FINANCE", accountId: "FIN-01" },
  { id: "STK-01", label: "Stock", role: "STOCK", accountId: "STK-01" },
];

function healthDot(h: LinkHealth) {
  return h === "UP"
    ? "bg-[var(--ok-dot)]"
    : h === "DEGRADED"
      ? "bg-[var(--warn-dot)]"
      : "bg-[var(--crit-dot)]";
}

export default function TopBar({
  snapshot,
  activeTab,
  soundEnabled,
  micActive,
  simOpen,
  voiceOpen,
  killPopoverOpen,
  pendingHandoffs = 0,
  capabilities = null,
  onChangeTab,
  onToggleSound,
  onToggleMic,
  onToggleSim,
  onToggleVoice,
  onToggleKillPopover,
  onSetCloudAi,
  onOpenEmergency,
  onOpenEvals,
  onOpenDemo,
}: TopBarProps) {
  const { user, switchRole } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [holdProgress, setHoldProgress] = useState(0);
  const [linksOpen, setLinksOpen] = useState(false);
  const [capsOpen, setCapsOpen] = useState(false);
  const holdTimerRef = useRef<number | null>(null);
  const holdStartRef = useRef<number>(0);

  const stopHold = () => {
    if (holdTimerRef.current !== null) {
      cancelAnimationFrame(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    setHoldProgress(0);
  };

  const startHold = () => {
    stopHold();
    holdStartRef.current = performance.now();
    const tick = (now: number) => {
      const pct = Math.min(100, ((now - holdStartRef.current) / 600) * 100);
      setHoldProgress(pct);
      if (pct >= 100) {
        holdTimerRef.current = null;
        setHoldProgress(0);
        onToggleKillPopover(false);
        onSetCloudAi(!snapshot.cloud_ai_enabled);
      } else {
        holdTimerRef.current = requestAnimationFrame(tick);
      }
    };
    holdTimerRef.current = requestAnimationFrame(tick);
  };

  useEffect(() => () => stopHold(), []);

  const openExceptionsCount = snapshot.exceptions.filter(
    (e) => e.status === "OPEN"
  ).length;
  const openCareCount = snapshot.assistance_requests.filter(
    (r) => r.status === "DELIVERED" || r.status === "ESCALATED"
  ).length;
  const offlineDevices = snapshot.devices.filter(
    (d) => d.link_status !== "UP"
  ).length;

  const overallHealth: LinkHealth =
    snapshot.links.USB === "DOWN" || snapshot.links["ESP-NOW"] === "DOWN"
      ? "DOWN"
      : snapshot.links.USB === "DEGRADED" ||
          snapshot.links["ESP-NOW"] === "DEGRADED" ||
          snapshot.links.VOICE !== "UP"
        ? "DEGRADED"
        : "UP";

  const visibleTabs =
    user.role === "ADMIN"
      ? [
          { id: "appointments" as ViewTab, label: "Appointments", badge: openExceptionsCount },
          { id: "assistance" as ViewTab, label: "Bedside Care", badge: openCareCount },
          { id: "devices" as ViewTab, label: "Devices & Audit", badge: offlineDevices },
          { id: "receptionist" as ViewTab, label: "Receptionist & Handoffs", badge: pendingHandoffs },
          { id: "finance" as ViewTab, label: "Finance & Payroll", badge: 0 },
          { id: "inventory" as ViewTab, label: "Stock & Inventory", badge: 0 },
        ]
      : user.role === "DOCTOR"
        ? [{ id: "appointments" as ViewTab, label: "Cardiology OPD", badge: openExceptionsCount }]
        : user.role === "NURSE"
          ? [
              { id: "assistance" as ViewTab, label: "Ward 2 Care", badge: openCareCount },
              { id: "devices" as ViewTab, label: "Devices & Rebind", badge: offlineDevices },
              { id: "inventory" as ViewTab, label: "Ward Stock", badge: 0 },
            ]
          : user.role === "FINANCE"
            ? [{ id: "finance" as ViewTab, label: "Finance & Payroll", badge: 0 }]
            : user.role === "STOCK"
              ? [{ id: "inventory" as ViewTab, label: "Stock & Inventory", badge: 0 }]
              : [{ id: "assistance" as ViewTab, label: "My Bedside & Visit", badge: 0 }];

  const isStaffRole =
    user.role !== "PATIENT" &&
    user.role !== "OUTPATIENT" &&
    user.role !== "INPATIENT";

  return (
    <header className="relative z-30 flex w-full shrink-0 flex-col border-b border-[var(--line)] bg-[var(--bg-1)]">
      <div className="flex h-[52px] w-full items-center justify-between gap-2 px-4">
        {/* Left: Brand + Active Profile + All Logins */}
        <div className="flex min-w-0 items-center gap-2">
          <Link
            href="/"
            className="flex shrink-0 items-center rounded-lg px-1.5 py-1 transition hover:bg-[var(--bg-2)]"
            title="Back to SAATHI Overview"
          >
            <SaathiLogo size="sm" showWordmark />
          </Link>

          <span className="hidden rounded-full border border-[var(--brand-border)] bg-[var(--brand-soft)] px-2.5 py-0.5 num text-[10px] font-semibold text-[var(--brand)] sm:inline-flex">
            {user.role} · {user.name}
          </span>

          <Link
            href="/login"
            className="inline-flex h-7 items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--bg-2)] px-2.5 text-[11px] font-semibold text-[var(--text-2)] transition hover:border-[var(--brand)] hover:text-[var(--brand)]"
            title="Switch account on full Sign-In screen"
          >
            <LogOut className="h-3 w-3" />
            <span className="hidden sm:inline">All Logins</span>
          </Link>

          {isStaffRole && (
            <a
              href="/console?role=PATIENT&account=UH-2088"
              target="_blank"
              rel="noreferrer"
              className="hidden h-7 items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--bg-0)] px-2.5 text-[11px] font-medium text-[var(--text-2)] transition hover:border-[var(--brand)] hover:text-[var(--brand)] xl:inline-flex"
              title="Open Outpatient View in a separate tab for live side-by-side sync"
            >
              <span>Patient Tab</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </div>

        {/* Center: Segmented View Switcher */}
        <nav
          className="hidden items-center gap-1 overflow-x-auto rounded-lg border border-[var(--line)] bg-[var(--bg-2)] p-1 lg:flex"
          aria-label="Primary Views"
        >
          {visibleTabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onChangeTab(tab.id)}
                className={`inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition whitespace-nowrap ${
                  active
                    ? "bg-[var(--bg-1)] text-[var(--text-1)] shadow-sm"
                    : "bg-transparent text-[var(--text-2)] hover:text-[var(--text-1)]"
                }`}
              >
                <span>{tab.label}</span>
                {tab.badge > 0 && (
                  <span className="rounded-full bg-[var(--crit-bg)] px-1.5 py-0.2 num text-[10px] font-semibold text-[var(--crit)]">
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Right: Utility Controls */}
        <div className="flex shrink-0 items-center gap-1.5">
          {(user.role === "ADMIN" || user.role === "NURSE") && onOpenEmergency && (
            <button
              type="button"
              onClick={onOpenEmergency}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--crit-border)] bg-[var(--crit-bg)] px-2.5 text-xs font-semibold text-[var(--crit)] transition hover:opacity-90"
              title="Dispatch incoming emergency arrival to free/least-busy doctor"
            >
              <Siren className="h-3.5 w-3.5" />
              <span className="hidden md:inline">+ Emergency</span>
            </button>
          )}

          {onOpenEvals && (
            <button
              type="button"
              onClick={onOpenEvals}
              className="hidden h-8 items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--bg-0)] px-2.5 num text-[11px] font-medium text-[var(--text-2)] transition hover:border-[var(--brand)] hover:text-[var(--brand)] sm:inline-flex"
              title="Open 55-Scenario Eval & Baseline Evidence Modal (Shift+E)"
            >
              <Award className="h-3.5 w-3.5" />
              <span>Evals</span>
            </button>
          )}

          {onOpenDemo && user.role === "ADMIN" && (
            <button
              type="button"
              onClick={onOpenDemo}
              className="hidden h-8 items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--bg-0)] px-2.5 num text-[11px] font-medium text-[var(--text-2)] transition hover:border-[var(--brand)] hover:text-[var(--brand)] xl:inline-flex"
              title="Open Stage Demo Runner (Ctrl+Shift+D)"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>Demo</span>
            </button>
          )}

          {capabilities && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setCapsOpen((v) => !v)}
                className="hidden h-8 items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--bg-0)] px-2.5 num text-[10px] font-semibold text-[var(--text-2)] hover:text-[var(--text-1)] 2xl:inline-flex"
                title="System Voice & Cloud Provider Capabilities"
              >
                <span>{capabilities.cloud_provider}</span>
              </button>
              {capsOpen && (
                <div className="absolute right-0 top-10 z-50 w-60 rounded-xl border border-[var(--line)] bg-[var(--bg-1)] p-3 text-[11px] shadow-[var(--shadow-pop)]">
                  <div className="mb-1.5 font-semibold text-[var(--text-1)]">
                    Channel Capabilities
                  </div>
                  <div className="space-y-1 text-[var(--text-2)]">
                    <div className="flex justify-between">
                      <span>Browser Voice</span>
                      <strong className="text-[var(--text-1)]">
                        {capabilities.browser_voice ? "ON" : "OFF"}
                      </strong>
                    </div>
                    <div className="flex justify-between">
                      <span>Sarvam AI</span>
                      <strong className="text-[var(--text-1)]">
                        {capabilities.sarvam_enabled ? "CONFIGURED" : "LOCAL"}
                      </strong>
                    </div>
                    <div className="flex justify-between">
                      <span>Gemini Flash</span>
                      <strong className="text-[var(--text-1)]">
                        {capabilities.gemini_enabled ? "CONFIGURED" : "LOCAL"}
                      </strong>
                    </div>
                    <div className="flex justify-between">
                      <span>PSTN Telephony</span>
                      <span>{capabilities.telephony ? "ON" : "SIM/WEB"}</span>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="relative">
            <button
              type="button"
              onClick={() => setLinksOpen((v) => !v)}
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--bg-0)] px-2.5 num text-[11px] font-medium text-[var(--text-1)] transition hover:border-[var(--line-strong)]"
              title="Inspect USB, ESP-NOW Mesh & Voice link health"
            >
              <span className={`h-2 w-2 rounded-full ${healthDot(overallHealth)}`} />
              <Activity className="h-3 w-3 text-[var(--text-3)]" />
              <span className="hidden sm:inline">Links</span>
            </button>

            {linksOpen && (
              <div className="absolute right-0 top-10 z-50 w-64 rounded-xl border border-[var(--line)] bg-[var(--bg-1)] p-3 shadow-[var(--shadow-pop)]">
                <div className="mb-2 text-[11px] font-semibold text-[var(--text-1)]">
                  Hardware &amp; Pipeline Links
                </div>
                <div className="space-y-2 num text-[11px]">
                  {(
                    [
                      ["Gateway USB", snapshot.links.USB],
                      ["ESP-NOW Mesh", snapshot.links["ESP-NOW"]],
                      ["Voice Pipeline", snapshot.links.VOICE],
                    ] as [string, LinkHealth][]
                  ).map(([label, h]) => (
                    <div
                      key={label}
                      className="flex items-center justify-between rounded-lg border border-[var(--line)] bg-[var(--bg-0)] px-2.5 py-1.5"
                    >
                      <span className="text-[var(--text-2)]">{label}</span>
                      <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--text-1)]">
                        <span className={`h-1.5 w-1.5 rounded-full ${healthDot(h)}`} />
                        {h}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={onToggleVoice}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition ${
              voiceOpen
                ? "border-[var(--brand)] bg-[var(--brand-soft)] text-[var(--brand)]"
                : "border-[var(--line)] bg-[var(--bg-0)] text-[var(--text-2)] hover:text-[var(--text-1)]"
            }`}
            title="Open Universal Access Voice Receptionist"
          >
            <Mic className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Voice</span>
          </button>

          <button
            type="button"
            onClick={onToggleMic}
            className={`hidden h-8 items-center rounded-lg border px-2 transition sm:inline-flex ${
              micActive
                ? "border-[var(--ok-border)] bg-[var(--ok-bg)] text-[var(--ok)]"
                : "border-[var(--line)] bg-[var(--bg-0)] text-[var(--text-2)] hover:text-[var(--text-1)]"
            }`}
            title="Toggle live 24-band microphone spectrum"
          >
            {micActive ? <Mic className="h-3.5 w-3.5" /> : <MicOff className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            className="inline-flex h-8 items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--bg-2)] px-2.5 text-xs font-medium text-[var(--text-1)] transition hover:border-[var(--line-strong)]"
            title="Toggle White/Sage (Light) / Night Shift (Dark)"
          >
            {theme === "light" ? (
              <Sun className="h-3.5 w-3.5 text-[#D97706]" />
            ) : (
              <Moon className="h-3.5 w-3.5 text-[#5B9DF0]" />
            )}
            <span className="hidden lg:inline">{theme === "light" ? "Light" : "Dark"}</span>
          </button>

          <button
            type="button"
            onClick={onToggleSound}
            className={`inline-flex h-8 items-center rounded-lg border px-2 transition ${
              soundEnabled
                ? "border-[var(--brand-border)] bg-[var(--brand-soft)] text-[var(--brand)]"
                : "border-[var(--line)] bg-[var(--bg-0)] text-[var(--text-2)] hover:text-[var(--text-1)]"
            }`}
            title={soundEnabled ? "Mute CRIT alert chime" : "Enable sound alerts"}
          >
            {soundEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
          </button>

          {user.role === "ADMIN" && (
            <>
              <button
                type="button"
                onClick={onToggleSim}
                className={`hidden h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition xl:inline-flex ${
                  simOpen
                    ? "border-[var(--brand)] bg-[var(--brand-soft)] text-[var(--brand)]"
                    : "border-[var(--line)] bg-[var(--bg-0)] text-[var(--text-2)] hover:text-[var(--text-1)]"
                }`}
              >
                <Sliders className="h-3.5 w-3.5" />
                <span>Sim</span>
              </button>

              <div className="relative">
                <button
                  type="button"
                  onClick={() => onToggleKillPopover(!killPopoverOpen)}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 num text-[11px] font-semibold transition ${
                    snapshot.cloud_ai_enabled
                      ? "border-[var(--ok-border)] bg-[var(--ok-bg)] text-[var(--ok)]"
                      : "border-[var(--crit-border)] bg-[var(--crit-bg)] text-[var(--crit)]"
                  }`}
                  title="Arm Kill-AI / Cloud Outage circuit breaker (Ctrl+Shift+K)"
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      snapshot.cloud_ai_enabled ? "bg-[var(--ok-dot)]" : "bg-[var(--crit-dot)]"
                    }`}
                  />
                  <span>{snapshot.cloud_ai_enabled ? "Cloud AI" : "Local Only"}</span>
                </button>

                {killPopoverOpen && (
                  <div className="absolute right-0 top-10 z-50 w-72 rounded-xl border border-[var(--line)] bg-[var(--bg-1)] p-4 shadow-[var(--shadow-pop)]">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-[var(--text-1)]">
                        {snapshot.cloud_ai_enabled
                          ? "Switch to Local Mode"
                          : "Restore Cloud AI Link"}
                      </span>
                      <span className="num text-[10px] text-[var(--text-3)]">
                        Ctrl+Shift+K
                      </span>
                    </div>
                    <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--text-2)]">
                      {snapshot.cloud_ai_enabled
                        ? "Cuts Cloud AI sessions. Ward Gateway, hardware buttons, and Layer-2 Safety remain operational locally."
                        : "Probes cloud endpoint before restoring OneVisit Waitlist Sniper & NLU routing."}
                    </p>

                    <button
                      type="button"
                      onMouseDown={startHold}
                      onMouseUp={stopHold}
                      onMouseLeave={stopHold}
                      onTouchStart={startHold}
                      onTouchEnd={stopHold}
                      className={`relative mt-3 flex h-9 w-full items-center justify-center overflow-hidden rounded-lg border num text-[11px] font-semibold ${
                        snapshot.cloud_ai_enabled
                          ? "border-[var(--crit-border)] bg-[var(--crit-bg)] text-[var(--crit)]"
                          : "border-[var(--ok-border)] bg-[var(--ok-bg)] text-[var(--ok)]"
                      }`}
                    >
                      <span
                        className="absolute inset-y-0 left-0 bg-current opacity-15 transition-none"
                        style={{ width: `${holdProgress}%` }}
                      />
                      <span className="relative z-10">
                        {holdProgress > 0
                          ? `Holding (${Math.round(holdProgress)}%)`
                          : snapshot.cloud_ai_enabled
                            ? "Hold 600ms to Cut Cloud AI"
                            : "Hold 600ms to Restore Cloud AI"}
                      </span>
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Always-Visible 7-Role Hierarchy Switcher Ribbon + Compact View Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--line)] bg-[var(--bg-2)] px-4 py-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-3)]">
            Switch Role:
          </span>
          {ROLE_SWITCH_PILLS.map((pill) => {
            const active = user.id === pill.id;
            return (
              <button
                key={pill.id}
                type="button"
                onClick={() => switchRole(pill.role, pill.accountId)}
                className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition whitespace-nowrap ${
                  active
                    ? "border-[var(--brand)] bg-[var(--brand)] text-white"
                    : "border-[var(--line)] bg-[var(--bg-1)] text-[var(--text-2)] hover:border-[var(--brand)] hover:text-[var(--brand)]"
                }`}
              >
                {pill.label}
              </button>
            );
          })}
        </div>

        {/* Mobile/Tablet view tabs fallback when main center tabs hide below lg */}
        {visibleTabs.length > 1 && (
          <div className="flex flex-wrap items-center gap-1 lg:hidden">
            {visibleTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => onChangeTab(tab.id)}
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                  activeTab === tab.id
                    ? "bg-[var(--brand)] text-white"
                    : "bg-[var(--bg-1)] text-[var(--text-2)]"
                }`}
              >
                {tab.label}
                {tab.badge > 0 ? ` (${tab.badge})` : ""}
              </button>
            ))}
          </div>
        )}
      </div>
    </header>
  );
}
