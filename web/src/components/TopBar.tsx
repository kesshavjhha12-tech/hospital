"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Activity,
  ExternalLink,
  Mic,
  MicOff,
  Moon,
  Plus,
  Siren,
  Sliders,
  Sun,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { useTheme } from "@/lib/theme-context";
import type { LinkHealth, Snapshot, UserRole } from "@/types/saathi";

export type ViewTab = "appointments" | "assistance" | "devices";

interface TopBarProps {
  snapshot: Snapshot;
  activeTab: ViewTab;
  soundEnabled: boolean;
  micActive: boolean;
  simOpen: boolean;
  voiceOpen: boolean;
  killPopoverOpen: boolean;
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
}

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
  onChangeTab,
  onToggleSound,
  onToggleMic,
  onToggleSim,
  onToggleVoice,
  onToggleKillPopover,
  onSetCloudAi,
  onOpenEmergency,
}: TopBarProps) {
  const { user, switchRole } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [holdProgress, setHoldProgress] = useState(0);
  const [linksOpen, setLinksOpen] = useState(false);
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
        ]
      : user.role === "DOCTOR"
        ? [{ id: "appointments" as ViewTab, label: "Cardiology OPD", badge: openExceptionsCount }]
        : user.role === "NURSE"
          ? [
              { id: "assistance" as ViewTab, label: "Ward 2 Care", badge: openCareCount },
              { id: "devices" as ViewTab, label: "Gateway OLED", badge: offlineDevices },
            ]
          : [{ id: "assistance" as ViewTab, label: "My Bedside & Visit", badge: 0 }];

  return (
    <header className="relative z-30 flex h-[56px] w-full shrink-0 items-center justify-between gap-3 border-b border-[var(--line)] bg-[var(--bg-1)] px-4">
      {/* Left: Brand + Role Pill + Role Switcher + Open Patient View */}
      <div className="flex min-w-0 items-center gap-2.5">
        <Link
          href="/"
          className="flex shrink-0 items-center gap-2 rounded-lg px-1.5 py-1 transition hover:bg-[var(--bg-2)]"
          title="Back to SAATHI Overview"
        >
          <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--brand-border)] bg-[var(--brand-soft)] text-[var(--brand)]">
            <Plus className="h-4 w-4 stroke-[2.5]" />
          </span>
          <span className="num text-xs font-bold tracking-wider text-[var(--text-1)]">
            SAATHI
          </span>
        </Link>

        <span className="hidden rounded-full border border-[var(--brand-border)] bg-[var(--brand-soft)] px-2.5 py-0.5 num text-[10px] font-semibold text-[var(--brand)] sm:inline-flex">
          {user.role} · {user.name}
        </span>

        <select
          aria-label="Switch Role"
          value={`${user.role}:${user.id}`}
          onChange={(e) => {
            const [r, accId] = e.target.value.split(":");
            switchRole(r as UserRole, accId);
          }}
          className="h-8 rounded-lg border border-[var(--line)] bg-[var(--bg-2)] px-2 text-[11px] font-medium text-[var(--text-1)] outline-none focus:border-[var(--brand)]"
        >
          <option value="ADMIN:OPS-01">Role: Command Ops (Admin)</option>
          <option value="DOCTOR:DOC-01">Role: Doctor (Dr. Kavitha Rao)</option>
          <option value="NURSE:NUR-02">Role: Ward Nurse (Meera K.)</option>
          <option value="PATIENT:UH-2088">
            Patient · At Home (Ananya Sharma · OPD)
          </option>
          <option value="PATIENT:UH-2041">
            Patient · In Bed 102 (Ramesh Kumar · Inpatient)
          </option>
        </select>

        {user.role !== "PATIENT" && (
          <a
            href="/console?role=PATIENT&account=UH-2088"
            target="_blank"
            rel="noreferrer"
            className="hidden h-8 items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--bg-0)] px-2.5 text-[11px] font-medium text-[var(--text-2)] transition hover:border-[var(--brand)] hover:text-[var(--brand)] 2xl:inline-flex"
            title="Open Outpatient View in a separate tab for live side-by-side sync"
          >
            <span>Patient Tab</span>
            <ExternalLink className="h-3 w-3" />
          </a>
        )}
      </div>

      {/* Center: Segmented View Switcher */}
      <nav
        className="hidden items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--bg-2)] p-1 md:flex"
        aria-label="Primary Views"
      >
        {visibleTabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onChangeTab(tab.id)}
              className={`inline-flex h-7 items-center gap-1.5 rounded-md px-3 text-xs font-medium transition whitespace-nowrap ${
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

      {/* Right: Compact System Links Popover + Emergency + Voice + Theme Toggle + Sound + Admin Kill-AI */}
      <div className="flex shrink-0 items-center gap-1.5">
        {(user.role === "ADMIN" || user.role === "NURSE") && onOpenEmergency && (
          <button
            type="button"
            onClick={onOpenEmergency}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--crit-border)] bg-[var(--crit-bg)] px-2.5 text-xs font-semibold text-[var(--crit)] transition hover:opacity-90"
            title="Dispatch incoming emergency arrival to free/least-busy doctor"
          >
            <Siren className="h-3.5 w-3.5" />
            <span className="hidden md:inline">+ Emergency Arrival</span>
          </button>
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
            <span className="hidden sm:inline">System Links</span>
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
          title="Toggle Clinical Daylight (Light) / Night Shift (Dark)"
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
    </header>
  );
}
