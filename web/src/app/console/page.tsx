"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import {
  Activity,
  Award,
  ExternalLink,
  LogOut,
  Mic,
  MicOff,
  Moon,
  Shield,
  Siren,
  Sliders,
  Sparkles,
  Sun,
  Volume2,
  VolumeX,
} from "lucide-react";
import BottomBar from "@/components/BottomBar";
import CareBridgePanel from "@/components/CareBridgePanel";
import {
  CommandPalette,
  DismissModal,
  ShortcutSheet,
} from "@/components/CommandPalette";
import DemoDrawer from "@/components/DemoDrawer";
import DevicesAuditPanel from "@/components/DevicesAuditPanel";
import EmergencyDispatchModal from "@/components/EmergencyDispatchModal";
import EvalEvidenceModal from "@/components/EvalEvidenceModal";
import FinanceDashboard from "@/components/FinanceDashboard";
import InspectorDrawer from "@/components/InspectorDrawer";
import LiveActivityTicker from "@/components/LiveActivityTicker";
import OneVisitPanel from "@/components/OneVisitPanel";
import ReceptionistPanel from "@/components/ReceptionistPanel";
import {
  DoctorWorkspace,
  FinanceManagerWorkspace,
  NurseWorkspace,
  PatientWorkspace,
  StockManagerWorkspace,
} from "@/components/RoleWorkspaces";
import SaathiLogo from "@/components/SaathiLogo";
import SimulatorDrawer from "@/components/SimulatorDrawer";
import SpeakToFunction from "@/components/SpeakToFunction";
import StatusBadge from "@/components/StatusBadge";
import StockManagerPanel from "@/components/StockManagerPanel";
import type { ViewTab } from "@/components/TopBar";
import VoiceConsole from "@/components/VoiceConsole";
import { makeOpId, saathiServerApi } from "@/lib/api";

const SaathiAgentStage = dynamic(() => import("@/components/SaathiAgentStage"), {
  ssr: false,
  loading: () => (
    <div className="flex min-h-[380px] items-center justify-center rounded-2xl border border-[var(--line)] bg-[var(--bg-0)] num text-xs text-[var(--text-3)]">
      Initializing Hospital 3D Digital Twin...
    </div>
  ),
});
import { useAuth } from "@/lib/auth-context";
import { useSaathiRealtime } from "@/lib/saathi-realtime";
import { useTheme } from "@/lib/theme-context";
import { getOrCreateAudioContext, playCritChime } from "@/lib/sound";
import type {
  AssistanceRequest,
  DeviceBinding,
  EvalReport,
  EventRow,
  InspectorSelection,
  LinkHealth,
  OneVisitException,
  OpdSlot,
  UserRole,
} from "@/types/saathi";

const CONSOLE_ROLE_PILLS: {
  id: string;
  label: string;
  role: UserRole;
  accountId: string;
  dot: string;
}[] = [
  { id: "OPS-01", label: "Admin", role: "ADMIN", accountId: "OPS-01", dot: "bg-[#516B53]" },
  { id: "DOC-01", label: "Doctor", role: "DOCTOR", accountId: "DOC-01", dot: "bg-[#2A8C82]" },
  { id: "NUR-02", label: "Nurse", role: "NURSE", accountId: "NUR-02", dot: "bg-[#E7A544]" },
  { id: "UH-2088", label: "Patient (Home)", role: "PATIENT", accountId: "UH-2088", dot: "bg-[#3DBE8B]" },
  { id: "UH-2041", label: "Patient (Bed 102)", role: "PATIENT", accountId: "UH-2041", dot: "bg-[#A9443A]" },
  { id: "FIN-01", label: "Finance", role: "FINANCE", accountId: "FIN-01", dot: "bg-[#5B9DF0]" },
  { id: "STK-01", label: "Stock", role: "STOCK", accountId: "STK-01", dot: "bg-[#9A6414]" },
];

export default function CommandCenterPage() {
  const { user, switchRole } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [activeTab, setActiveTab] = useState<ViewTab>("appointments");
  const [compactDensity, setCompactDensity] = useState(false);
  const [filterQuery, setFilterQuery] = useState("");
  const filterInputRef = useRef<HTMLInputElement>(null);
  const [capsOpen, setCapsOpen] = useState(false);
  const [holdProgress, setHoldProgress] = useState(0);
  const holdTimerRef = useRef<number | null>(null);
  const holdStartRef = useRef<number>(0);

  const [inspector, setInspector] = useState<InspectorSelection | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(false);

  const [simOpen, setSimOpen] = useState(false);
  const [demoOpen, setDemoOpen] = useState(false);
  const [emergencyModalOpen, setEmergencyModalOpen] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [detectedLang, setDetectedLang] = useState("AUTO");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [evalModalOpen, setEvalModalOpen] = useState(false);
  const [evalReport, setEvalReport] = useState<EvalReport | null>(null);
  const [killPopoverOpen, setKillPopoverOpen] = useState(false);
  const [dismissTarget, setDismissTarget] = useState<{
    kind: "request" | "exception";
    id: string;
    label: string;
  } | null>(null);

  const [soundEnabled, setSoundEnabled] = useState(false);
  const [micActive, setMicActive] = useState(false);
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const micCtxRef = useRef<AudioContext | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const {
    snapshot,
    heldCount,
    wsStatus,
    clockOffsetMs,
    activeSpark,
    replanStats,
    capabilities,
    opNotice,
    toasts,
    busy,
    applySnapshot,
    applyHeldNow,
    execOp,
    showNotice,
    dismissToast,
    financeRevision,
    inventoryRevision,
    receptionistRevision,
  } = useSaathiRealtime({ soundEnabled, inspectorOpen });

  useEffect(() => {
    if (user.role === "DOCTOR") setActiveTab("appointments");
    else if (
      user.role === "NURSE" ||
      user.role === "PATIENT" ||
      user.role === "OUTPATIENT" ||
      user.role === "INPATIENT"
    ) {
      setActiveTab("assistance");
    } else if (user.role === "FINANCE") {
      setActiveTab("finance");
    } else if (user.role === "STOCK") {
      setActiveTab("inventory");
    }
  }, [user.role]);

  // Open Voice Receptionist automatically when navigated via /console?voice=1
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("voice") === "1") {
      setVoiceOpen(true);
      setActiveTab("assistance");
    } else if (params.get("tab") === "assistance") {
      setActiveTab("assistance");
    } else if (params.get("tab") === "devices") {
      setActiveTab("devices");
    } else if (params.get("tab") === "receptionist") {
      setActiveTab("receptionist");
    } else if (params.get("tab") === "finance") {
      setActiveTab("finance");
    } else if (params.get("tab") === "inventory") {
      setActiveTab("inventory");
    }
  }, []);

  const refreshEvals = useCallback(async () => {
    try {
      const rep = await saathiServerApi.getLatestEvals();
      setEvalReport(rep);
    } catch {
      // ignore if backend not ready yet
    }
  }, []);

  useEffect(() => {
    refreshEvals();
  }, [refreshEvals]);

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const handleToggleSound = () => {
    if (!soundEnabled) {
      getOrCreateAudioContext();
      playCritChime();
      setSoundEnabled(true);
    } else {
      setSoundEnabled(false);
    }
  };

  const handleToggleMic = async () => {
    if (micActive) {
      micStreamRef.current?.getTracks().forEach((t) => t.stop());
      await micCtxRef.current?.close();
      micStreamRef.current = null;
      micCtxRef.current = null;
      setAnalyser(null);
      setMicActive(false);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const ctx = new AudioContext();
      const src = ctx.createMediaStreamSource(stream);
      const node = ctx.createAnalyser();
      node.fftSize = 1024;
      src.connect(node);
      // Intentionally disconnected from ctx.destination to avoid speaker feedback

      micStreamRef.current = stream;
      micCtxRef.current = ctx;
      setAnalyser(node);
      setMicActive(true);
    } catch {
      showNotice(
        "WARN",
        "Microphone permission unavailable — showing 'No microphone signal'"
      );
    }
  };

  useEffect(() => {
    return () => {
      micStreamRef.current?.getTracks().forEach((t) => t.stop());
      micCtxRef.current?.close();
    };
  }, []);

  const selectedKey = useMemo(() => {
    if (!inspector) return null;
    if (inspector.kind === "exception") return `exc:${inspector.item.id}`;
    if (inspector.kind === "slot") return `slot:${inspector.item.id}`;
    if (inspector.kind === "request") return `req:${inspector.item.id}`;
    if (inspector.kind === "audit") return `audit:${inspector.item.seq}`;
    return `dev:${inspector.item.device_id}`;
  }, [inspector]);

  // Keep selected item fresh by ID (never array index)
  const selectedRequest: AssistanceRequest | null = useMemo(() => {
    if (!snapshot) return null;
    if (inspector?.kind === "request") {
      return (
        snapshot.assistance_requests.find((r) => r.id === inspector.item.id) ||
        snapshot.assistance_requests[0] ||
        null
      );
    }
    return snapshot.assistance_requests[0] || null;
  }, [snapshot, inspector]);

  const selectedNodeKey = useMemo(() => {
    if (inspector?.kind === "request") return `Bed ${inspector.item.bed_id}`;
    if (inspector?.kind === "slot") return inspector.item.room_no;
    if (inspector?.kind === "device" && inspector.item.bed_id) {
      return inspector.item.device_type === "WARD_GATEWAY"
        ? "Gateway"
        : `Bed ${inspector.item.bed_id}`;
    }
    return null;
  }, [inspector]);

  const handleSelectNode = useCallback(
    (nodeId: string) => {
      if (!snapshot) return;
      if (nodeId.startsWith("Bed ")) {
        const bedId = nodeId.replace("Bed ", "");
        const req =
          snapshot.assistance_requests.find((r) => r.bed_id === bedId) || null;
        if (req) {
          setInspector({ kind: "request", item: req });
          setInspectorOpen(true);
          return;
        }
      }
      if (nodeId.startsWith("Consult") || nodeId === "Lab") {
        const slot = snapshot.opd_slots.find((s) => s.room_no === nodeId);
        if (slot) {
          setInspector({ kind: "slot", item: slot });
          setInspectorOpen(true);
        }
      }
    },
    [snapshot]
  );

  const attemptResolve = useCallback(
    (req: AssistanceRequest) => {
      if (req.status !== "ACKNOWLEDGED") {
        showNotice("WARN", "Acknowledge before resolving");
        return;
      }
      execOp(`Resolve Bed ${req.bed_id}`, (opId) =>
        saathiServerApi.resolveRequest(req.id, opId)
      );
    },
    [execOp, showNotice]
  );

  const moveSelection = useCallback(
    (delta: 1 | -1) => {
      if (!snapshot) return;
      if (activeTab === "appointments") {
        const items: InspectorSelection[] = [
          ...snapshot.exceptions.map(
            (item) => ({ kind: "exception", item }) as InspectorSelection
          ),
          ...snapshot.opd_slots.map(
            (item) => ({ kind: "slot", item }) as InspectorSelection
          ),
        ];
        if (!items.length) return;
        const curIdx = items.findIndex((it) => {
          if (it.kind === "exception" && inspector?.kind === "exception") {
            return it.item.id === inspector.item.id;
          }
          if (it.kind === "slot" && inspector?.kind === "slot") {
            return it.item.id === inspector.item.id;
          }
          return false;
        });
        const nextIdx =
          curIdx === -1
            ? 0
            : Math.max(0, Math.min(items.length - 1, curIdx + delta));
        setInspector(items[nextIdx]);
      } else if (activeTab === "assistance") {
        const reqs = snapshot.assistance_requests;
        if (!reqs.length) return;
        const curIdx =
          inspector?.kind === "request"
            ? reqs.findIndex((r) => r.id === inspector.item.id)
            : -1;
        const nextIdx =
          curIdx === -1
            ? 0
            : Math.max(0, Math.min(reqs.length - 1, curIdx + delta));
        setInspector({ kind: "request", item: reqs[nextIdx] });
      } else {
        const devs = snapshot.devices;
        if (!devs.length) return;
        const curIdx =
          inspector?.kind === "device"
            ? devs.findIndex((d) => d.device_id === inspector.item.device_id)
            : -1;
        const nextIdx =
          curIdx === -1
            ? 0
            : Math.max(0, Math.min(devs.length - 1, curIdx + delta));
        setInspector({ kind: "device", item: devs[nextIdx] });
      }
    },
    [snapshot, activeTab, inspector]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "k") {
        if (user.role === "ADMIN") {
          e.preventDefault();
          setKillPopoverOpen((v) => !v);
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "d") {
        e.preventDefault();
        setDemoOpen((v) => !v);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
        return;
      }
      if (e.key === "Escape") {
        setPaletteOpen(false);
        setShortcutsOpen(false);
        setEvalModalOpen(false);
        setKillPopoverOpen(false);
        setEmergencyModalOpen(false);
        setDismissTarget(null);
        setInspectorOpen(false);
        return;
      }

      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
        return;
      }

      if (e.shiftKey && e.key.toLowerCase() === "e") {
        e.preventDefault();
        refreshEvals();
        setEvalModalOpen((v) => !v);
        return;
      }

      if (e.key === "1" && user.role === "ADMIN") setActiveTab("appointments");
      else if (e.key === "2" && (user.role === "ADMIN" || user.role === "NURSE")) setActiveTab("assistance");
      else if (e.key === "3" && (user.role === "ADMIN" || user.role === "NURSE")) setActiveTab("devices");
      else if (e.key === "/") {
        e.preventDefault();
        filterInputRef.current?.focus();
      } else if (e.key === "?") {
        setShortcutsOpen((v) => !v);
      } else if (e.key.toLowerCase() === "d") {
        setCompactDensity((v) => !v);
      } else if (e.key === " ") {
        if (heldCount > 0) {
          e.preventDefault();
          applyHeldNow();
        }
      } else if (e.key.toLowerCase() === "j") {
        moveSelection(1);
      } else if (e.key.toLowerCase() === "k") {
        moveSelection(-1);
      } else if (e.key === "Enter" && inspector) {
        setInspectorOpen(true);
      } else if ((user.role === "ADMIN" || user.role === "NURSE") && e.key.toLowerCase() === "a" && selectedRequest) {
        execOp(`Ack Bed ${selectedRequest.bed_id}`, (opId) =>
          saathiServerApi.acknowledgeRequest(selectedRequest.id, {
            op_id: opId,
            ack_origin: "console",
          })
        );
      } else if ((user.role === "ADMIN" || user.role === "NURSE") && e.key.toLowerCase() === "r" && selectedRequest) {
        attemptResolve(selectedRequest);
      } else if ((user.role === "ADMIN" || user.role === "NURSE") && e.key.toLowerCase() === "n" && selectedRequest) {
        execOp(`Route Bed ${selectedRequest.bed_id} -> NURSE`, (opId) =>
          saathiServerApi.routeRequest(
            selectedRequest.id,
            "NURSE",
            "Keyboard N nurse route",
            opId
          )
        );
      } else if ((user.role === "ADMIN" || user.role === "NURSE") && e.key.toLowerCase() === "e" && selectedRequest) {
        execOp(
          `Escalate Bed ${selectedRequest.bed_id}`,
          (opId) =>
            saathiServerApi.escalateRequest(
              selectedRequest.id,
              "Keyboard E escalation",
              opId
            ),
          "CRIT"
        );
      } else if ((user.role === "ADMIN" || user.role === "NURSE") && e.key.toLowerCase() === "x") {
        if (inspector?.kind === "exception") {
          setDismissTarget({
            kind: "exception",
            id: inspector.item.id,
            label: inspector.item.title,
          });
        } else if (selectedRequest) {
          setDismissTarget({
            kind: "request",
            id: selectedRequest.id,
            label: `Bed ${selectedRequest.bed_id} ${selectedRequest.request_type}`,
          });
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    user.role,
    heldCount,
    applyHeldNow,
    moveSelection,
    inspector,
    selectedRequest,
    execOp,
    attemptResolve,
    refreshEvals,
  ]);

  const commands = useMemo(
    () => [
      {
        id: "tab-1",
        label: "View 1: Appointments & Exceptions (OneVisit)",
        hint: "Key 1",
        action: () => setActiveTab("appointments"),
      },
      {
        id: "tab-2",
        label: "View 2: Bedside Care Queue (CareBridge)",
        hint: "Key 2",
        action: () => setActiveTab("assistance"),
      },
      {
        id: "tab-3",
        label: "View 3: Devices & Audit",
        hint: "Key 3",
        action: () => setActiveTab("devices"),
      },
      {
        id: "voice",
        label: "Toggle Universal Access Voice Receptionist",
        hint: "Voice AI chip",
        action: () => setVoiceOpen((v) => !v),
      },
      {
        id: "demo",
        label: "Toggle Stage Demo Runner",
        hint: "Ctrl+Shift+D",
        action: () => setDemoOpen((v) => !v),
      },
      {
        id: "density",
        label: `Toggle Compact Row Density (${compactDensity ? "38px" : "28px"})`,
        hint: "Key D",
        action: () => setCompactDensity((v) => !v),
      },
      {
        id: "sim",
        label: "Toggle Hardware & Scenario Simulator",
        hint: "Drawer",
        action: () => setSimOpen((v) => !v),
      },
      {
        id: "kill-arm",
        label: "Arm Kill-AI / Cloud Outage Circuit Breaker",
        hint: "Ctrl+Shift+K",
        action: () => setKillPopoverOpen(true),
      },
    ],
    [compactDensity]
  );

  const stopKillHold = useCallback(() => {
    if (holdTimerRef.current !== null) {
      cancelAnimationFrame(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    setHoldProgress(0);
  }, []);

  const startKillHold = useCallback(() => {
    if (!snapshot) return;
    stopKillHold();
    holdStartRef.current = performance.now();
    const tick = (now: number) => {
      const pct = Math.min(100, ((now - holdStartRef.current) / 600) * 100);
      setHoldProgress(pct);
      if (pct >= 100) {
        holdTimerRef.current = null;
        setHoldProgress(0);
        setKillPopoverOpen(false);
        const nextMode = !snapshot.cloud_ai_enabled;
        execOp(
          nextMode ? "Restore Cloud AI" : "Kill-AI Offline Mode",
          (opId) => saathiServerApi.setSystemMode(nextMode, opId),
          nextMode ? "OK" : "CRIT"
        );
      } else {
        holdTimerRef.current = requestAnimationFrame(tick);
      }
    };
    holdTimerRef.current = requestAnimationFrame(tick);
  }, [snapshot, stopKillHold, execOp]);

  useEffect(() => () => stopKillHold(), [stopKillHold]);

  if (!snapshot) {
    return (
      <div className="saathi-canvas-bg flex min-h-screen items-center justify-center p-6 num text-xs text-[var(--text-2)]">
        Connecting to SAATHI Ward 2 Kernel...
      </div>
    );
  }

  const openBedsideCount = snapshot.assistance_requests.filter(
    (r) => r.status !== "RESOLVED"
  ).length;
  const urgentBedsideCount = snapshot.assistance_requests.filter(
    (r) =>
      r.status !== "RESOLVED" &&
      (r.status === "ESCALATED" || Boolean(r.clinical_warning))
  ).length;
  const bookedOpdCount = snapshot.opd_slots.filter(
    (s) => s.status === "BOOKED"
  ).length;
  const openOpdCount = snapshot.opd_slots.filter(
    (s) => s.status === "OPEN"
  ).length;
  const openExceptionsCount = snapshot.exceptions.filter(
    (e) => e.status === "OPEN"
  ).length;
  const offlineDevices = snapshot.devices.filter(
    (d) => d.link_status !== "UP"
  ).length;
  const activeEmergencyCases = (snapshot.emergency_cases || []).filter(
    (c) => c.status !== "RESOLVED"
  );
  const avgDoctorWait = snapshot.doctors.length
    ? Math.round(
        snapshot.doctors.reduce(
          (acc, d) => acc + d.ewma_consult_mins + d.delay_mins,
          0
        ) / snapshot.doctors.length
      )
    : 0;
  const delayedDoctorsCount = snapshot.doctors.filter(
    (d) => d.status === "DELAYED"
  ).length;

  const visibleRoleTabs: { id: ViewTab; label: string; badge: number }[] =
    user.role === "ADMIN"
      ? [
          { id: "appointments", label: "Appointments", badge: openExceptionsCount },
          { id: "assistance", label: "Bedside Care", badge: openBedsideCount },
          { id: "devices", label: "Devices & Audit", badge: offlineDevices },
          { id: "receptionist", label: "Receptionist & Handoffs", badge: 0 },
          { id: "finance", label: "Finance & Payroll", badge: 0 },
          { id: "inventory", label: "Stock & Inventory", badge: 0 },
        ]
      : user.role === "NURSE"
        ? [
            { id: "assistance", label: "Ward 2 Care", badge: openBedsideCount },
            { id: "devices", label: "Devices & Rebind", badge: offlineDevices },
            { id: "inventory", label: "Ward Stock", badge: 0 },
          ]
        : [];

  const isStaff =
    user.role !== "PATIENT" &&
    user.role !== "OUTPATIENT" &&
    user.role !== "INPATIENT";

  return (
    <div className="saathi-canvas-bg flex min-h-screen w-full flex-col overflow-x-hidden overflow-y-auto text-[var(--text-1)]">
      <LiveActivityTicker toasts={toasts} onDismiss={dismissToast} />

      {/* Slim Single-Row Sticky Command Header */}
      <header className="saathi-glass-header sticky top-0 z-40 shrink-0">
        <div className="mx-auto flex min-h-16 max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-2 lg:px-8">
          {/* Left: Framed Logo + Serif SAATHI + Pulsing Live Sync Pill */}
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="flex items-center gap-2.5 rounded-xl border border-[var(--line)] bg-[var(--bg-1)] px-2 py-1 shadow-sm transition hover:border-[var(--brand)]"
              title="Back to SAATHI Overview"
            >
              <SaathiLogo size="md" showWordmark={false} />
              <div className="pr-1">
                <span className="font-editorial block text-base font-bold leading-none tracking-wide text-[var(--text-1)]">
                  SAATHI
                </span>
                <span className="mt-0.5 block num text-[9px] font-semibold text-[var(--text-3)]">
                  {user.name}
                </span>
              </div>
            </Link>

            <span
              className={`hidden items-center gap-1.5 rounded-full border px-2.5 py-1 num text-[10px] font-semibold sm:inline-flex ${
                wsStatus === "UP"
                  ? "border-[var(--ok-border)] bg-[var(--ok-bg)] text-[var(--ok)]"
                  : "border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn)]"
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  wsStatus === "UP"
                    ? "animate-pulse bg-[var(--ok-dot)]"
                    : "bg-[var(--warn-dot)]"
                }`}
              />
              <span>{wsStatus === "UP" ? "LIVE SYNC" : wsStatus}</span>
            </span>
          </div>

          {/* Center: Segmented Frosted Pill Rail for all 7 Role Hierarchies */}
          <div
            className="saathi-pill-rail flex max-w-full flex-wrap items-center gap-1 rounded-2xl p-1"
            role="navigation"
            aria-label="7 Role Hierarchy Switcher"
          >
            {CONSOLE_ROLE_PILLS.map((pill) => {
              const active = user.id === pill.id;
              return (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => switchRole(pill.role, pill.accountId)}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-[11px] font-semibold transition whitespace-nowrap ${
                    active
                      ? "bg-[#4B664E] text-white shadow-sm"
                      : "text-[var(--text-2)] hover:bg-[var(--bg-1)]/70 hover:text-[var(--text-1)]"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      active ? "bg-[#E7A544]" : pill.dot
                    }`}
                  />
                  <span>{pill.label}</span>
                </button>
              );
            })}
          </div>

          {/* Right: Compact Utility Pills */}
          <div className="flex flex-wrap items-center gap-1.5">
            {capabilities && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setCapsOpen((v) => !v)}
                  className="hidden h-8 items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--bg-1)] px-2.5 num text-[10px] font-semibold text-[var(--text-2)] hover:text-[var(--text-1)] 2xl:inline-flex"
                  title="System Voice & Cloud Capabilities"
                >
                  <Activity className="h-3 w-3 text-[var(--brand)]" />
                  <span>{capabilities.cloud_provider}</span>
                </button>
                {capsOpen && (
                  <div className="saathi-bento absolute right-0 top-10 z-50 w-60 p-3.5 text-[11px]">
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
                        <span>USB / ESP-NOW</span>
                        <strong className="text-[var(--text-1)]">
                          {snapshot.links.USB} / {snapshot.links["ESP-NOW"]}
                        </strong>
                      </div>
                      <div className="flex justify-between">
                        <span>Cloud Provider</span>
                        <strong className="text-[var(--text-1)]">
                          {capabilities.cloud_provider}
                        </strong>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={toggleTheme}
              className="inline-flex h-8 items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--bg-1)] px-2.5 text-xs font-medium text-[var(--text-1)] transition hover:border-[var(--line-strong)]"
              title="Toggle White/Sage (Light) / Night Shift (Dark)"
            >
              {theme === "light" ? (
                <Sun className="h-3.5 w-3.5 text-[#D97706]" />
              ) : (
                <Moon className="h-3.5 w-3.5 text-[#5B9DF0]" />
              )}
              <span className="hidden xl:inline">{theme === "light" ? "Light" : "Dark"}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                refreshEvals();
                setEvalModalOpen(true);
              }}
              className="inline-flex h-8 items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--bg-1)] px-2.5 num text-[11px] font-medium text-[var(--text-2)] transition hover:border-[var(--brand)] hover:text-[var(--brand)]"
              title="Open 55-Scenario Eval & Baseline Evidence Modal (Shift+E)"
            >
              <Award className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Evals</span>
            </button>

            {user.role === "ADMIN" && (
              <button
                type="button"
                onClick={() => setDemoOpen((v) => !v)}
                className={`inline-flex h-8 items-center gap-1 rounded-full border px-2.5 num text-[11px] font-medium transition ${
                  demoOpen
                    ? "border-[var(--brand)] bg-[var(--brand-soft)] text-[var(--brand)]"
                    : "border-[var(--line)] bg-[var(--bg-1)] text-[var(--text-2)] hover:border-[var(--brand)] hover:text-[var(--brand)]"
                }`}
                title="Open Stage Demo Runner (Ctrl+Shift+D)"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Demo</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setVoiceOpen((v) => !v)}
              className={`inline-flex h-8 items-center gap-1 rounded-full border px-2.5 text-[11px] font-semibold transition ${
                voiceOpen
                  ? "border-[var(--brand)] bg-[var(--brand-soft)] text-[var(--brand)]"
                  : "border-[var(--line)] bg-[var(--bg-1)] text-[var(--text-2)] hover:text-[var(--text-1)]"
              }`}
              title="Open Universal Access Voice Receptionist"
            >
              <Mic className="h-3.5 w-3.5" />
              <span className="hidden xl:inline">Voice</span>
            </button>

            <button
              type="button"
              onClick={handleToggleSound}
              className={`inline-flex h-8 items-center rounded-full border px-2 transition ${
                soundEnabled
                  ? "border-[var(--brand-border)] bg-[var(--brand-soft)] text-[var(--brand)]"
                  : "border-[var(--line)] bg-[var(--bg-1)] text-[var(--text-2)] hover:text-[var(--text-1)]"
              }`}
              title={soundEnabled ? "Mute CRIT chime" : "Enable sound alerts"}
            >
              {soundEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
            </button>

            {user.role === "ADMIN" && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setKillPopoverOpen(!killPopoverOpen)}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 num text-[11px] font-semibold transition ${
                    snapshot.cloud_ai_enabled
                      ? killPopoverOpen
                        ? "border-[#E7A544] bg-[#FAF6EC] text-[#9A6414]"
                        : "border-[var(--ok-border)] bg-[var(--ok-bg)] text-[var(--ok)]"
                      : "saathi-btn-danger"
                  }`}
                  title="Arm Kill-AI / Cloud Outage circuit breaker (Ctrl+Shift+K)"
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      snapshot.cloud_ai_enabled ? "bg-[var(--ok-dot)]" : "bg-white animate-pulse"
                    }`}
                  />
                  <span>{snapshot.cloud_ai_enabled ? "Cloud AI" : "Local Only"}</span>
                </button>

                {killPopoverOpen && (
                  <div className="saathi-bento absolute right-0 top-10 z-50 w-72 p-4">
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
                      onMouseDown={startKillHold}
                      onMouseUp={stopKillHold}
                      onMouseLeave={stopKillHold}
                      onTouchStart={startKillHold}
                      onTouchEnd={stopKillHold}
                      className={`relative mt-3 flex h-9 w-full items-center justify-center overflow-hidden rounded-full border num text-[11px] font-semibold ${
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
            )}

            <Link
              href="/login"
              className="inline-flex h-8 items-center gap-1 rounded-full border border-[var(--line-strong)] bg-[var(--bg-1)] px-3 text-[11px] font-semibold text-[var(--text-1)] transition hover:border-[var(--brand)] hover:text-[var(--brand)]"
              title="All Logins & Role Cards"
            >
              <LogOut className="h-3 w-3" />
              <span className="hidden sm:inline">All Logins</span>
            </Link>
          </div>
        </div>
      </header>

      <DemoDrawer
        open={demoOpen}
        snapshot={snapshot}
        busy={busy}
        onClose={() => setDemoOpen(false)}
        onResetStage={() =>
          execOp("Stage Reset", () => saathiServerApi.demoResetStage())
        }
        onStep2Bed102Water={() => {
          setActiveTab("assistance");
          execOp(
            "Step 2: Bed 102 Fasting Water",
            () => saathiServerApi.demoStep2Bed102Water(),
            "WARN"
          );
        }}
        onStep3GatewayAck={() => {
          setActiveTab("assistance");
          execOp("Step 3: Gateway Physical ACK", () =>
            saathiServerApi.demoStep3GatewayAck()
          );
        }}
        onStep4OneVisit={(kind) => {
          setActiveTab("appointments");
          execOp(
            `Step 4: OneVisit (${kind})`,
            () => saathiServerApi.demoStep4OneVisit(kind),
            kind === "delay" ? "WARN" : "OK"
          );
        }}
        onStep7UsbFault={(action) => {
          setActiveTab("devices");
          execOp(
            `Step 7: USB ${action}`,
            () => saathiServerApi.demoStep7UsbFault(action),
            action === "disconnect" ? "CRIT" : "OK"
          );
        }}
        onStep8VerifyAudit={() => saathiServerApi.auditVerify()}
        onTriggerEmergency={() => {
          setDemoOpen(false);
          setEmergencyModalOpen(true);
        }}
      />

      <VoiceConsole
        open={voiceOpen}
        snapshot={snapshot}
        micActive={micActive}
        detectedLang={detectedLang}
        capabilities={capabilities}
        analyser={analyser}
        onClose={() => setVoiceOpen(false)}
        onToggleMic={handleToggleMic}
        onSendUtterance={async (payload) => {
          const res = await saathiServerApi.voiceIntent({
            ...payload,
            op_id: makeOpId("voice"),
          });
          if (res.detected_lang) setDetectedLang(res.detected_lang);
          applySnapshot(res.snapshot, true);
          return res;
        }}
        onVoiceListeningChange={async (listening, lang) => {
          setDetectedLang(lang);
          try {
            const res = await saathiServerApi.voiceState(listening, lang);
            applySnapshot(res.snapshot, true);
          } catch {
            // ignore transient voice state update error
          }
        }}
      />

      <SimulatorDrawer
        open={simOpen}
        snapshot={snapshot}
        busy={busy}
        onClose={() => setSimOpen(false)}
        onSimBed102Water={() => {
          setActiveTab("assistance");
          execOp(
            "Bed 102 Fasting Water",
            (opId) =>
              saathiServerApi.createCarebridgeRequest({
                op_id: opId,
                device_id: "Patient_Controller_01",
                bed_id: "102",
                request_type: "WATER",
                source: "PHYSICAL_BUTTON",
              }),
            "WARN"
          );
        }}
        onSimGatewayAck={() => {
          setActiveTab("assistance");
          execOp("Gateway Physical ACK", () => saathiServerApi.simGatewayAck());
        }}
        onSimUsbPull={(pulled) =>
          execOp(
            pulled ? "USB Pull (DOWN)" : "USB Reconnect (UP)",
            () => saathiServerApi.simUsbPull(pulled),
            pulled ? "CRIT" : "OK"
          )
        }
        onSimBacklogFlush={() => {
          setActiveTab("assistance");
          execOp(
            "Offline Backlog Flush",
            () => saathiServerApi.simBacklogFlush(),
            "INFO"
          );
        }}
        onSimDoctorDelay={() => {
          setActiveTab("appointments");
          const doc = snapshot.doctors[0];
          const delay = doc.status === "DELAYED" ? 0 : 20;
          execOp(
            delay > 0 ? `${doc.room_no} +20m Delay` : `${doc.room_no} Restored`,
            (opId) =>
              saathiServerApi.doctorDelay({
                op_id: opId,
                doctor_id: doc.id,
                delay_mins: delay,
                status: delay > 0 ? "DELAYED" : "AVAILABLE",
              }),
            delay > 0 ? "WARN" : "OK"
          );
        }}
        onSimCancelSnipe={() => {
          setActiveTab("appointments");
          const slot =
            snapshot.opd_slots.find(
              (s) => s.status === "BOOKED" && s.department === "Cardiology"
            ) || snapshot.opd_slots.find((s) => s.status === "BOOKED");
          if (!slot) return;
          execOp("Cancel & Waitlist Sniper", (opId) =>
            saathiServerApi.cancelAndSnipe({ op_id: opId, slot_id: slot.id })
          );
        }}
        onSimLabReady={() => {
          setActiveTab("appointments");
          const lab =
            snapshot.lab_orders.find((l) => l.status !== "REPORT_READY") ||
            snapshot.lab_orders[0];
          if (!lab) return;
          execOp(
            "Lab Report Ready (Boomerang)",
            (opId) =>
              saathiServerApi.labUpdate({
                op_id: opId,
                lab_order_id: lab.id,
                status: "REPORT_READY",
              }),
            "INFO"
          );
        }}
        onVoiceIntent={(payload) =>
          execOp(
            "Voice Intent",
            (opId) => saathiServerApi.voiceIntent({ ...payload, op_id: opId }),
            payload.simulate_cloud_error ? "WARN" : "INFO"
          )
        }
        onReset={() => execOp("Reset Baseline", () => saathiServerApi.simReset())}
      />

      {!snapshot.cloud_ai_enabled && (
        <div className="flex shrink-0 items-center justify-between border-b border-[var(--warn-border)] bg-[var(--warn-bg)] px-5 py-1.5 text-xs text-[var(--warn)]">
          <span className="font-medium">
            Local Mode Active — Hardware &amp; Rules Running
          </span>
          <span className="hidden num text-[11px] sm:inline">
            Bedside CareBridge &amp; Layer-2 Clinical Bypass remain fully operational
          </span>
        </div>
      )}

      <main className="relative mx-auto w-full max-w-[1440px] flex-1 space-y-8 px-6 pt-8 pb-36 lg:px-10">
        {opNotice && (
          <div className="pointer-events-none fixed left-1/2 top-20 z-40 -translate-x-1/2 rounded-full border border-[var(--line)] bg-[var(--bg-1)] px-3 py-1 shadow-[var(--shadow-pop)]">
            <StatusBadge status={opNotice.status} label={opNotice.text} />
          </div>
        )}

        {/* Inline Page-Flow Section Tabs (for multi-view staff roles) */}
        {(visibleRoleTabs.length > 0 || isStaff) && (
          <div className="flex flex-wrap items-center justify-between gap-3 py-1">
            <div className="flex flex-wrap items-center gap-2.5">
              {visibleRoleTabs.map((tab) => {
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`inline-flex h-9 items-center gap-2 rounded-full px-4 text-xs font-semibold transition whitespace-nowrap ${
                      active
                        ? "saathi-btn-primary"
                        : "border border-[var(--line)] bg-[var(--bg-1)] text-[var(--text-2)] hover:border-[var(--brand)] hover:text-[var(--text-1)]"
                    }`}
                  >
                    <span>{tab.label}</span>
                    {tab.badge > 0 && (
                      <span
                        className={`rounded-full px-2 py-0.5 num text-[10px] font-semibold ${
                          active
                            ? "bg-white/20 text-white"
                            : "bg-[var(--crit-bg)] text-[var(--crit)]"
                        }`}
                      >
                        {tab.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {user.role === "ADMIN" && (
                <button
                  type="button"
                  onClick={() => setSimOpen((v) => !v)}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition ${
                    simOpen
                      ? "border-[var(--brand)] bg-[var(--brand-soft)] text-[var(--brand)]"
                      : "border-[var(--line)] bg-[var(--bg-1)] text-[var(--text-2)]"
                  }`}
                >
                  <Sliders className="h-3.5 w-3.5" />
                  <span>Simulator</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleToggleMic}
                className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium ${
                  micActive
                    ? "border-[var(--ok-border)] bg-[var(--ok-bg)] text-[var(--ok)]"
                    : "border-[var(--line)] bg-[var(--bg-1)] text-[var(--text-2)]"
                }`}
              >
                {micActive ? <Mic className="h-3.5 w-3.5" /> : <MicOff className="h-3.5 w-3.5" />}
                <span>{micActive ? "Mic Spectrum ON" : "Mic Spectrum"}</span>
              </button>
              {isStaff && (
                <a
                  href="/console?role=PATIENT&account=UH-2088"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--bg-1)] px-3 text-xs font-medium text-[var(--text-2)] transition hover:border-[var(--brand)] hover:text-[var(--brand)]"
                >
                  <span>Patient Tab</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              )}
            </div>
          </div>
        )}

        {user.role === "PATIENT" ||
        user.role === "OUTPATIENT" ||
        user.role === "INPATIENT" ? (
          <PatientWorkspace
            key={user.id}
            user={user}
            snapshot={snapshot}
            nowMs={nowMs}
            clockOffsetMs={clockOffsetMs}
            soundEnabled={soundEnabled}
            busy={busy}
            onRequestHelp={(requestType) => {
              const matchedPatient =
                snapshot.patients.find(
                  (p) =>
                    (user.uhid && p.uhid === user.uhid) ||
                    (user.patient_id && p.id === user.patient_id) ||
                    (user.bed_id && p.bed_id === user.bed_id)
                ) || null;
              execOp(`Request ${requestType}`, (opId) =>
                saathiServerApi.createCarebridgeRequest({
                  op_id: opId,
                  bed_id: matchedPatient?.bed_id || user.bed_id || "102",
                  request_type: requestType,
                  source: "CONSOLE",
                })
              );
            }}
            onVerifyCaregiver={(patientId, verified) =>
              execOp("Verify Caregiver", (opId) =>
                saathiServerApi.verifyCaregiver({
                  op_id: opId,
                  patient_id: patientId,
                  verified,
                })
              )
            }
            onUpdateTravel={(patientId, payload) =>
              execOp(`Route ${payload.location_label}`, (opId) =>
                saathiServerApi.updateTravelProfile(patientId, {
                  ...payload,
                  op_id: opId,
                })
              )
            }
            onJourneyAction={(patientId, payload) =>
              execOp(`Journey ${payload.action}`, (opId) =>
                saathiServerApi.patientJourneyAction(patientId, {
                  ...payload,
                  op_id: opId,
                })
              )
            }
            onUpdateChecklist={(patientId, payload) =>
              execOp("Pre-Visit Checklist", (opId) =>
                saathiServerApi.updatePrepChecklist(patientId, {
                  ...payload,
                  op_id: opId,
                })
              )
            }
            onBookAppointment={(patientId, payload) =>
              execOp("Book OPD Appointment", (opId) =>
                saathiServerApi.bookPatientAppointment(patientId, {
                  ...payload,
                  op_id: opId,
                })
              )
            }
            onMarkNotificationRead={(notifId) =>
              execOp("Mark Notification Read", () =>
                saathiServerApi.markNotificationRead(notifId)
              )
            }
            onOpenVoice={() => setVoiceOpen(true)}
            onApplySnapshot={(nextSnap) => applySnapshot(nextSnap, true)}
            onNotice={showNotice}
          />
        ) : user.role === "FINANCE" ? (
          <FinanceManagerWorkspace
            snapshot={snapshot}
            financeRevision={financeRevision}
            busy={busy}
            onApplySnapshot={(nextSnap) => applySnapshot(nextSnap, true)}
            onNotice={showNotice}
          />
        ) : user.role === "STOCK" ? (
          <StockManagerWorkspace
            inventoryRevision={inventoryRevision}
            onApplySnapshot={(nextSnap) => applySnapshot(nextSnap, true)}
            onNotice={showNotice}
          />
        ) : user.role === "DOCTOR" ? (
          <DoctorWorkspace
            user={user}
            snapshot={snapshot}
            nowMs={nowMs}
            clockOffsetMs={clockOffsetMs}
            busy={busy}
            soundEnabled={soundEnabled}
            themeMode={theme}
            activeSpark={activeSpark}
            analyser={analyser}
            micActive={micActive}
            detectedLang={detectedLang}
            replanStats={replanStats}
            onDoctorDelay={(docId, delayMins, status) =>
              execOp(
                `Doctor ${status}`,
                (opId) =>
                  saathiServerApi.doctorDelay({
                    op_id: opId,
                    doctor_id: docId,
                    delay_mins: delayMins,
                    status,
                  }),
                status === "DELAYED" ? "WARN" : "OK"
              )
            }
            onCompleteConsult={(slotId) =>
              execOp(`Complete Slot #${slotId}`, (opId) =>
                saathiServerApi.completeConsult({ op_id: opId, slot_id: slotId })
              )
            }
            onCallNext={async (docId, slotId) => {
              const opId = makeOpId("callnext");
              showNotice(
                "INFO",
                slotId ? "sent: Call Selected Patient Now" : "sent: Complete & Call Next Patient"
              );
              try {
                const res = await saathiServerApi.callNextPatient(docId, opId, slotId);
                applySnapshot(res.snapshot, true, null, res.replan || null);
                showNotice(
                  "OK",
                  res.called_patient
                    ? `confirmed: Called ${res.called_patient} to ${res.room_no}`
                    : `confirmed: Queue cleared in ${res.room_no}`
                );
                return res;
              } catch (err) {
                showNotice(
                  "CRIT",
                  `rejected: ${err instanceof Error ? err.message : "Call Next failed"}`
                );
                return { called_patient: null, room_no: "Consult 1", notified_count: 0 };
              }
            }}
            onSaveAndReport={async (patientId, payload) => {
              await execOp(
                payload.publish ? "Publish Final Report" : "Save Report Draft",
                (opId) =>
                  saathiServerApi.updateAndReport(patientId, {
                    ...payload,
                    op_id: opId,
                  }),
                payload.publish ? "OK" : "INFO"
              );
            }}
            onAcceptException={(id) =>
              execOp("Accept Lab Boomerang", (opId) =>
                saathiServerApi.acceptException(id, opId)
              )
            }
            onAcceptEmergency={(caseId) =>
              execOp("Accept ER Dispatch", (opId) =>
                saathiServerApi.acceptEmergency(caseId, opId)
              )
            }
            onResolveEmergency={(caseId) =>
              execOp("Resolve Emergency", (opId) =>
                saathiServerApi.resolveEmergency(caseId, opId)
              )
            }
            onSelectSlot={(slot: OpdSlot) => {
              setInspector({ kind: "slot", item: slot });
              setInspectorOpen(true);
            }}
          />
        ) : user.role === "NURSE" && activeTab === "inventory" ? (
          <StockManagerPanel
            inventoryRevision={inventoryRevision}
            allowAdd={false}
            onApplySnapshot={(nextSnap) => applySnapshot(nextSnap, true)}
            onNotice={showNotice}
          />
        ) : user.role === "NURSE" && activeTab === "devices" ? (
          <DevicesAuditPanel
            snapshot={snapshot}
            nowMs={nowMs}
            clockOffsetMs={clockOffsetMs}
            compactDensity={compactDensity}
            selectedKey={selectedKey}
            onSelectDevice={(dev: DeviceBinding) => {
              setInspector({ kind: "device", item: dev });
              setInspectorOpen(true);
            }}
            onSelectAudit={(ev: EventRow) => {
              setInspector({ kind: "audit", item: ev });
              setInspectorOpen(true);
            }}
            onRebindBed={async (payload) => {
              await execOp(`Rebind ${payload.device_id}`, (opId) =>
                saathiServerApi.rebindBed({ ...payload, op_id: opId })
              );
            }}
          />
        ) : user.role === "NURSE" ? (
          <NurseWorkspace
            snapshot={snapshot}
            nowMs={nowMs}
            clockOffsetMs={clockOffsetMs}
            themeMode={theme}
            selectedRequest={selectedRequest}
            selectedNodeKey={selectedNodeKey}
            activeSpark={activeSpark}
            analyser={analyser}
            micActive={micActive}
            detectedLang={detectedLang}
            replanStats={replanStats}
            onSelectRequest={(req) => {
              setInspector({ kind: "request", item: req });
              setInspectorOpen(true);
            }}
            onSelectNode={handleSelectNode}
            onAck={(id) =>
              execOp("Ack Request", (opId) =>
                saathiServerApi.acknowledgeRequest(id, {
                  op_id: opId,
                  ack_origin: "console",
                })
              )
            }
            onResolve={(id) => {
              const target = snapshot.assistance_requests.find((r) => r.id === id);
              if (target) attemptResolve(target);
            }}
            onEscalate={(id) =>
              execOp(
                "Escalate Request",
                (opId) =>
                  saathiServerApi.escalateRequest(id, "Ward 2 Nurse escalation", opId),
                "CRIT"
              )
            }
            onRebindBed={(payload) =>
              execOp(`Rebind ${payload.device_id}`, (opId) =>
                saathiServerApi.rebindBed({ ...payload, op_id: opId })
              )
            }
          />
        ) : (
          <>
            {/* Active Emergency Dispatch Strip (ADMIN View) */}
            {(snapshot.emergency_cases || []).some((c) => c.status !== "RESOLVED") && (
              <div className="flex shrink-0 flex-col gap-2">
                {(snapshot.emergency_cases || [])
                  .filter((c) => c.status !== "RESOLVED")
                  .map((ec) => {
                    const sec = Math.max(
                      0,
                      Math.floor(
                        (nowMs + clockOffsetMs - new Date(ec.created_at).getTime()) / 1000
                      )
                    );
                    const elapsed = `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(
                      sec % 60
                    ).padStart(2, "0")}`;
                    return (
                      <div
                        key={ec.id}
                        className="animate-row-enter flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--crit-border)] bg-[var(--crit-bg)] px-4 py-2.5"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <Siren className="h-4 w-4 text-[var(--crit)]" />
                            <span className="text-xs font-bold text-[var(--crit)]">
                              {ec.case_code} · {ec.er_bay} ({ec.department}) →{" "}
                              {ec.assigned_doctor_name}
                            </span>
                            <span className="rounded-full border border-[var(--crit-border)] bg-[var(--bg-1)] px-2 py-0.5 num text-[10px] font-semibold text-[var(--crit)]">
                              {ec.status}
                            </span>
                            <span
                              className="num text-[11px] font-semibold text-[var(--text-1)]"
                              suppressHydrationWarning
                            >
                              {elapsed} elapsed
                            </span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-[var(--text-2)]">
                            {ec.brief_note} · Matched: {ec.assignment_reason}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          {ec.status === "DISPATCHED" && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                execOp("Accept ER Dispatch", (opId) =>
                                  saathiServerApi.acceptEmergency(ec.id, opId)
                                )
                              }
                              className="h-8 rounded-lg bg-[var(--crit)] px-3 text-xs font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
                            >
                              Accept
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              execOp("Resolve Emergency", (opId) =>
                                saathiServerApi.resolveEmergency(ec.id, opId)
                              )
                            }
                            className="h-8 rounded-lg border border-[var(--ok-border)] bg-[var(--bg-1)] px-3 text-xs font-semibold text-[var(--ok)] transition hover:bg-[var(--ok-bg)] disabled:opacity-50"
                          >
                            Mark Resolved
                          </button>
                        </div>
                      </div>
                    );
                  })}
              </div>
            )}

            {/* Band 1: ADMIN Role Banner Strip (single clean info banner, zero duplicate Emergency buttons) */}
            <section className="saathi-bento flex flex-wrap items-center justify-between gap-4 p-6">
              <div className="flex items-center gap-3.5">
                <span className="flex h-11 w-11 items-center justify-center rounded-2xl border border-[var(--brand-border)] bg-[var(--brand-soft)] text-[var(--brand)]">
                  <Shield className="h-5 w-5" />
                </span>
                <div>
                  <h1 className="font-editorial text-2xl font-semibold text-[var(--text-1)]">
                    Hospital Operations Command Center
                  </h1>
                  <p className="mt-0.5 text-xs text-[var(--text-2)]">
                    {user.name} ({user.id}) · Live OneVisit, CareBridge, Hardware &amp; Finance orchestration
                  </p>
                </div>
              </div>
              <StatusBadge
                status={wsStatus === "UP" ? "OK" : "WARN"}
                label={wsStatus === "UP" ? "Ward 2 Real-Time Sync Active" : wsStatus}
              />
            </section>

            {/* 4-Card KPI Strip */}
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-4">
              <div className="saathi-bento saathi-bento-hover relative overflow-hidden p-5">
                <span className="absolute inset-x-0 top-0 h-1 bg-[var(--brand)]" />
                <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-2)]">
                  Live OPD Queue
                </div>
                <div className="saathi-kpi-num mt-2 text-3xl text-[var(--text-1)]">
                  {bookedOpdCount}
                </div>
                <div className="mt-1 text-[11px] text-[var(--text-3)]">
                  {openOpdCount} open slots available · {avgDoctorWait}m avg wait
                </div>
              </div>

              <div className="saathi-bento saathi-bento-hover relative overflow-hidden p-5">
                <span className="absolute inset-x-0 top-0 h-1 bg-[var(--accent-amber)]" />
                <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-2)]">
                  Active Bedside Alerts
                </div>
                <div className="saathi-kpi-num mt-2 text-3xl text-[var(--warn)]">
                  {openBedsideCount}
                </div>
                <div className="mt-1 text-[11px] text-[var(--text-3)]">
                  {urgentBedsideCount > 0
                    ? `${urgentBedsideCount} nurse-only / urgent`
                    : "All requests routed cleanly"}
                </div>
              </div>

              <div className="saathi-bento saathi-bento-hover relative overflow-hidden p-5">
                <span className="absolute inset-x-0 top-0 h-1 bg-[var(--danger)]" />
                <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-2)]">
                  Emergency Holds
                </div>
                <div className="saathi-kpi-num mt-2 text-3xl text-[var(--danger)]">
                  {activeEmergencyCases.length}
                </div>
                <div className="mt-1 text-[11px] text-[var(--text-3)]">
                  {delayedDoctorsCount > 0
                    ? `${delayedDoctorsCount} delayed clinic${delayedDoctorsCount === 1 ? "" : "s"}`
                    : "All clinics coordinated"}
                </div>
              </div>

              <div className="saathi-bento saathi-bento-hover relative overflow-hidden p-5">
                <span className="absolute inset-x-0 top-0 h-1 bg-[#2A8C82]" />
                <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-2)]">
                  Safety &amp; Voice Pipeline
                </div>
                <div
                  className={`saathi-kpi-num mt-2 text-2xl ${
                    snapshot.chain_intact ? "text-[var(--ok)]" : "text-[var(--crit)]"
                  }`}
                >
                  {snapshot.chain_intact ? "Verified" : "Check"}
                </div>
                <div className="mt-1 text-[11px] text-[var(--text-3)]">
                  {snapshot.cloud_ai_enabled
                    ? "Layer-2 Gate + Cloud AI"
                    : "Local Rules Only"}
                </div>
              </div>
            </div>

            {/* Band 2: Spacious 2-Column Stage (3D Digital Twin 7-Col + ER Dispatch & Oversight 5-Col) */}
            <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
              <div className="saathi-bento min-h-[420px] overflow-hidden p-5 xl:col-span-7">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-editorial text-lg font-semibold text-[var(--text-1)]">
                      Ward 2 Digital Twin &amp; SAATHI Spatial Stage
                    </h2>
                    <p className="text-xs text-[var(--text-2)]">
                      Click Beds B101–B107 or Consult 1–3 to inspect live telemetry
                    </p>
                  </div>
                  <StatusBadge status="INFO" label="3D Live Twin" />
                </div>
                <div className="h-[360px] w-full overflow-hidden rounded-2xl border border-[var(--line)]">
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
                    onSelectNode={handleSelectNode}
                  />
                </div>
              </div>

              <div className="flex flex-col gap-6 xl:col-span-5">
                {/* Sole Prominent + Emergency Arrival Trigger */}
                <section className="relative overflow-hidden rounded-3xl border border-white/25 bg-gradient-to-br from-[#C75B46] to-[#A74238] p-6 text-white shadow-[0_18px_38px_-10px_rgba(167,66,56,0.48)]">
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 260 64"
                    fill="none"
                    className="pointer-events-none absolute -bottom-1 right-0 h-20 w-56 opacity-25"
                  >
                    <path
                      d="M2 36H48L62 24L76 48L92 10L106 54L122 34H166L180 20L194 44L208 32H258"
                      stroke="#FFE6DE"
                      strokeWidth="3"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                  <div className="relative z-10">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-white/20 px-3 py-0.5 num text-[10px] font-semibold">
                        <Siren className="h-3 w-3" />
                        <span>EMERGENCY AUTO-DISPATCH</span>
                      </span>
                      <span className="num text-[11px] font-semibold text-white/90">
                        {activeEmergencyCases.length} Active
                      </span>
                    </div>
                    <h3 className="font-editorial mt-3 text-xl font-semibold">
                      Rapid Trauma &amp; ER Routing
                    </h3>
                    <p className="mt-1 text-xs leading-relaxed text-white/85">
                      Matches free or least-busy specialist, pauses at-home OPD queues, and notifies families automatically.
                    </p>
                    <button
                      type="button"
                      onClick={() => setEmergencyModalOpen(true)}
                      className="mt-4 inline-flex h-10 items-center gap-2 rounded-full bg-white px-5 text-xs font-semibold text-[#A74238] shadow-sm transition hover:bg-white/90"
                    >
                      <Siren className="h-3.5 w-3.5" />
                      <span>+ Emergency Arrival</span>
                    </button>
                  </div>
                </section>

                <section className="saathi-bento flex-1 space-y-3 p-6">
                  <div className="flex items-center justify-between border-b border-[var(--line)] pb-2.5">
                    <h3 className="font-editorial text-base font-semibold text-[var(--text-1)]">
                      Live CareBridge Oversight
                    </h3>
                    <span className="num text-xs font-semibold text-[var(--text-3)]">
                      {openBedsideCount} open
                    </span>
                  </div>
                  <div className="space-y-2.5">
                    {snapshot.assistance_requests.slice(0, 4).map((req) => (
                      <div
                        key={`ov-${req.id}`}
                        onClick={() => {
                          setInspector({ kind: "request", item: req });
                          setInspectorOpen(true);
                        }}
                        className="cursor-pointer rounded-2xl border border-[var(--line)] bg-[var(--bg-0)] p-3.5 transition hover:border-[var(--brand)]"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="num text-xs font-bold text-[var(--text-1)]">
                            Bed {req.bed_id} · {req.request_type}
                          </span>
                          <StatusBadge
                            status={
                              req.status === "RESOLVED"
                                ? "OK"
                                : req.routed_reason === "NURSE NPO"
                                  ? "CRIT"
                                  : "WARN"
                            }
                            label={req.status}
                          />
                        </div>
                        <div className="mt-1 text-[11px] text-[var(--text-2)]">
                          {req.patient_name || "Unbound"} · {req.routed_reason || req.assigned_role}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              </div>
            </div>

            {/* Band 3: Full-Width Data & Queue Card (Zero Squished Columns) */}
            <div className="saathi-bento w-full overflow-x-auto p-6">
              {activeTab === "appointments" && (
                <OneVisitPanel
                  snapshot={snapshot}
                  nowMs={nowMs}
                  clockOffsetMs={clockOffsetMs}
                  compactDensity={compactDensity}
                  selectedKey={selectedKey}
                  filterQuery={filterQuery}
                  filterInputRef={filterInputRef}
                  onFilterChange={setFilterQuery}
                  onSelectException={(exc: OneVisitException) => {
                    setInspector({ kind: "exception", item: exc });
                    setInspectorOpen(true);
                  }}
                  onSelectSlot={(slot: OpdSlot) => {
                    setInspector({ kind: "slot", item: slot });
                    setInspectorOpen(true);
                  }}
                  onAcceptException={(id) =>
                    execOp("Accept Lab Boomerang", (opId) =>
                      saathiServerApi.acceptException(id, opId)
                    )
                  }
                  onBookAtomic={(slot, patId) =>
                    execOp(`Book ${slot.room_no} @ ${slot.slot_time}`, (opId) =>
                      saathiServerApi.bookAtomic({
                        op_id: opId,
                        slot_id: slot.id,
                        patient_id: patId,
                        expected_version: slot.version,
                      })
                    )
                  }
                  onCancelAndSnipe={(slotId) =>
                    execOp("Cancel & Waitlist Sniper", (opId) =>
                      saathiServerApi.cancelAndSnipe({ op_id: opId, slot_id: slotId })
                    )
                  }
                  onDoctorDelay={(docId, delayMins, status) =>
                    execOp(
                      `Doctor ${status}`,
                      (opId) =>
                        saathiServerApi.doctorDelay({
                          op_id: opId,
                          doctor_id: docId,
                          delay_mins: delayMins,
                          status,
                        }),
                      status === "DELAYED" ? "WARN" : "OK"
                    )
                  }
                />
              )}

              {activeTab === "assistance" && (
                <CareBridgePanel
                  snapshot={snapshot}
                  nowMs={nowMs}
                  clockOffsetMs={clockOffsetMs}
                  compactDensity={compactDensity}
                  selectedRequest={selectedRequest}
                  selectedNodeKey={selectedNodeKey}
                  activeSpark={activeSpark}
                  analyser={analyser}
                  micActive={micActive}
                  detectedLang={detectedLang}
                  replanStats={replanStats}
                  filterQuery={filterQuery}
                  filterInputRef={filterInputRef}
                  onFilterChange={setFilterQuery}
                  onSelectRequest={(req) => {
                    setInspector({ kind: "request", item: req });
                    setInspectorOpen(true);
                  }}
                  onSelectNode={handleSelectNode}
                  onAck={(id) =>
                    execOp("Ack Request", (opId) =>
                      saathiServerApi.acknowledgeRequest(id, {
                        op_id: opId,
                        ack_origin: "console",
                      })
                    )
                  }
                  onResolve={(id) => {
                    const target = snapshot.assistance_requests.find((r) => r.id === id);
                    if (target) attemptResolve(target);
                  }}
                />
              )}

              {activeTab === "devices" && (
                <DevicesAuditPanel
                  snapshot={snapshot}
                  nowMs={nowMs}
                  clockOffsetMs={clockOffsetMs}
                  compactDensity={compactDensity}
                  selectedKey={selectedKey}
                  onSelectDevice={(dev: DeviceBinding) => {
                    setInspector({ kind: "device", item: dev });
                    setInspectorOpen(true);
                  }}
                  onSelectAudit={(ev: EventRow) => {
                    setInspector({ kind: "audit", item: ev });
                    setInspectorOpen(true);
                  }}
                  onRebindBed={async (payload) => {
                    await execOp(`Rebind ${payload.device_id}`, (opId) =>
                      saathiServerApi.rebindBed({ ...payload, op_id: opId })
                    );
                  }}
                />
              )}

              {activeTab === "receptionist" && (
                <ReceptionistPanel
                  snapshot={snapshot}
                  receptionistRevision={receptionistRevision}
                  busy={busy}
                  onApplySnapshot={(nextSnap) => applySnapshot(nextSnap, true)}
                  onNotice={showNotice}
                />
              )}

              {activeTab === "finance" && (
                <FinanceDashboard
                  snapshot={snapshot}
                  financeRevision={financeRevision}
                  busy={busy}
                  onApplySnapshot={(nextSnap) => applySnapshot(nextSnap, true)}
                  onNotice={showNotice}
                />
              )}

              {activeTab === "inventory" && (
                <StockManagerPanel
                  inventoryRevision={inventoryRevision}
                  allowAdd
                  onApplySnapshot={(nextSnap) => applySnapshot(nextSnap, true)}
                  onNotice={showNotice}
                />
              )}
            </div>
          </>
        )}
      </main>

      <InspectorDrawer
        selection={inspectorOpen ? inspector : null}
        patients={snapshot.patients}
        onClose={() => setInspectorOpen(false)}
        onAckRequest={(id) =>
          execOp("Ack Request", (opId) =>
            saathiServerApi.acknowledgeRequest(id, {
              op_id: opId,
              ack_origin: "console",
            })
          )
        }
        onResolveRequest={(id) => {
          const target = snapshot.assistance_requests.find((r) => r.id === id);
          if (target) attemptResolve(target);
        }}
        onRouteNurse={(id) =>
          execOp("Route to NURSE", (opId) =>
            saathiServerApi.routeRequest(id, "NURSE", "Inspector nurse route", opId)
          )
        }
        onEscalateRequest={(id) =>
          execOp(
            "Escalate Request",
            (opId) =>
              saathiServerApi.escalateRequest(id, "Inspector escalation", opId),
            "CRIT"
          )
        }
        onAcceptException={(id) =>
          execOp("Accept Lab Boomerang", (opId) =>
            saathiServerApi.acceptException(id, opId)
          )
        }
        onOverrideSlot={(slotId, payload) =>
          execOp(`Override Slot #${slotId}`, (opId) =>
            saathiServerApi.overrideSlot(slotId, { ...payload, op_id: opId })
          )
        }
        onRebindBed={(payload) =>
          execOp(`Rebind ${payload.device_id}`, (opId) =>
            saathiServerApi.rebindBed({ ...payload, op_id: opId })
          )
        }
      />

      <BottomBar
        snapshot={snapshot}
        evalReport={evalReport}
        clockOffsetMs={clockOffsetMs}
        nowMs={nowMs}
        wsStatus={wsStatus}
        heldCount={heldCount}
        compactDensity={compactDensity}
        onApplyHeld={applyHeldNow}
        onOpenEvals={() => {
          refreshEvals();
          setEvalModalOpen(true);
        }}
        onOpenShortcuts={() => setShortcutsOpen(true)}
      />

      <EvalEvidenceModal
        open={evalModalOpen}
        report={evalReport}
        onClose={() => setEvalModalOpen(false)}
        onRefresh={refreshEvals}
      />

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        commands={commands}
      />
      <ShortcutSheet open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      <EmergencyDispatchModal
        open={emergencyModalOpen}
        doctors={snapshot.doctors}
        busy={busy}
        onClose={() => setEmergencyModalOpen(false)}
        onConfirm={async (payload) => {
          await execOp(
            `Emergency ${payload.er_bay}`,
            (opId) =>
              saathiServerApi.triggerEmergency({
                ...payload,
                op_id: opId,
              }),
            "CRIT"
          );
          setEmergencyModalOpen(false);
        }}
      />
      <DismissModal
        targetLabel={dismissTarget?.label || null}
        onCancel={() => setDismissTarget(null)}
        onConfirm={(reason) => {
          if (!dismissTarget) return;
          const target = dismissTarget;
          setDismissTarget(null);
          if (target.kind === "exception") {
            execOp("Dismiss Exception", (opId) =>
              saathiServerApi.dismissException(target.id, reason, opId)
            );
          } else {
            execOp("Dismiss Request", (opId) =>
              saathiServerApi.dismissRequest(target.id, reason, opId)
            );
          }
        }}
      />
      <SpeakToFunction
        user={user}
        snapshot={snapshot}
        activePatient={
          user.role === "PATIENT" ||
          user.role === "OUTPATIENT" ||
          user.role === "INPATIENT"
            ? snapshot.patients.find(
                (p) =>
                  (user.uhid && p.uhid === user.uhid) ||
                  (user.patient_id && p.id === user.patient_id) ||
                  (user.bed_id && p.bed_id === user.bed_id)
              ) || null
            : null
        }
        onExecuted={(nextSnap) => applySnapshot(nextSnap, true)}
        onNotice={showNotice}
      />
    </div>
  );
}
