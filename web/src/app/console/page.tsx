"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Siren } from "lucide-react";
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
import InspectorDrawer from "@/components/InspectorDrawer";
import LiveActivityTicker from "@/components/LiveActivityTicker";
import OneVisitPanel from "@/components/OneVisitPanel";
import {
  DoctorWorkspace,
  NurseWorkspace,
  PatientWorkspace,
} from "@/components/RoleWorkspaces";
import SimulatorDrawer from "@/components/SimulatorDrawer";
import SpeakToFunction from "@/components/SpeakToFunction";
import StatusBadge from "@/components/StatusBadge";
import TopBar, { type ViewTab } from "@/components/TopBar";
import VoiceConsole from "@/components/VoiceConsole";
import { makeOpId, saathiServerApi } from "@/lib/api";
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
  OneVisitException,
  OpdSlot,
} from "@/types/saathi";

export default function CommandCenterPage() {
  const { user } = useAuth();
  const { theme } = useTheme();
  const [activeTab, setActiveTab] = useState<ViewTab>("appointments");
  const [compactDensity, setCompactDensity] = useState(false);
  const [filterQuery, setFilterQuery] = useState("");
  const filterInputRef = useRef<HTMLInputElement>(null);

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
  } = useSaathiRealtime({ soundEnabled, inspectorOpen });

  useEffect(() => {
    if (user.role === "DOCTOR") setActiveTab("appointments");
    else if (user.role === "NURSE" || user.role === "PATIENT") {
      setActiveTab("assistance");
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

  if (!snapshot) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg-0)] p-6 num text-xs text-[var(--text-2)]">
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

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[var(--bg-0)] text-[var(--text-1)]">
      <LiveActivityTicker toasts={toasts} onDismiss={dismissToast} />
      <TopBar
        snapshot={snapshot}
        activeTab={activeTab}
        soundEnabled={soundEnabled}
        micActive={micActive}
        simOpen={simOpen}
        voiceOpen={voiceOpen}
        killPopoverOpen={killPopoverOpen}
        onChangeTab={setActiveTab}
        onToggleSound={handleToggleSound}
        onToggleMic={handleToggleMic}
        onToggleSim={() => setSimOpen((v) => !v)}
        onToggleVoice={() => setVoiceOpen((v) => !v)}
        onToggleKillPopover={setKillPopoverOpen}
        onSetCloudAi={(enabled) =>
          execOp(
            enabled ? "Restore Cloud AI" : "Kill-AI Offline Mode",
            (opId) => saathiServerApi.setSystemMode(enabled, opId),
            enabled ? "OK" : "CRIT"
          )
        }
        onOpenPalette={() => setPaletteOpen(true)}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        onOpenEmergency={() => setEmergencyModalOpen(true)}
      />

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

      <main className="relative mx-auto flex min-h-0 w-full max-w-[1600px] flex-1 flex-col gap-4 overflow-hidden px-5 py-4">
        {opNotice && (
          <div className="pointer-events-none absolute left-1/2 top-3 z-40 -translate-x-1/2 rounded-full border border-[var(--line)] bg-[var(--bg-1)] px-3 py-1 shadow-[var(--shadow-pop)]">
            <StatusBadge status={opNotice.status} label={opNotice.text} />
          </div>
        )}

        {user.role === "PATIENT" ? (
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
        ) : user.role === "NURSE" && activeTab !== "devices" ? (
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

            {/* Row 1: 4 Equal KPI Cards (h-[84px]) */}
            <div className="grid shrink-0 grid-cols-2 gap-4 lg:grid-cols-4">
              <div className="surface-card flex h-[84px] items-center justify-between px-4">
                <div>
                  <div className="text-[11px] font-medium text-[var(--text-2)]">
                    Open Bedside Calls
                  </div>
                  <div className="mt-0.5 text-[11px] text-[var(--text-3)]">
                    {urgentBedsideCount > 0
                      ? `${urgentBedsideCount} nurse-only / urgent`
                      : "All requests routed"}
                  </div>
                </div>
                <div className="num text-2xl font-semibold text-[var(--text-1)]">
                  {openBedsideCount}
                </div>
              </div>

              <div className="surface-card flex h-[84px] items-center justify-between px-4">
                <div>
                  <div className="text-[11px] font-medium text-[var(--text-2)]">
                    Active OPD Patients
                  </div>
                  <div className="mt-0.5 text-[11px] text-[var(--text-3)]">
                    {openOpdCount} open slots available
                  </div>
                </div>
                <div className="num text-2xl font-semibold text-[var(--text-1)]">
                  {bookedOpdCount}
                </div>
              </div>

              <div className="surface-card flex h-[84px] items-center justify-between px-4">
                <div>
                  <div className="text-[11px] font-medium text-[var(--text-2)]">
                    Avg Doctor Wait
                  </div>
                  <div className="mt-0.5 text-[11px] text-[var(--text-3)]">
                    {delayedDoctorsCount > 0
                      ? `${delayedDoctorsCount} delayed clinic${delayedDoctorsCount === 1 ? "" : "s"}`
                      : "All clinics on pace"}
                  </div>
                </div>
                <div className="num text-2xl font-semibold text-[var(--text-1)]">
                  {avgDoctorWait}m
                </div>
              </div>

              <div className="surface-card flex h-[84px] items-center justify-between px-4">
                <div>
                  <div className="text-[11px] font-medium text-[var(--text-2)]">
                    System Safety
                  </div>
                  <div className="mt-0.5 text-[11px] text-[var(--text-3)]">
                    {snapshot.cloud_ai_enabled
                      ? "Layer-2 Gate + Cloud AI"
                      : "Local Rules Only"}
                  </div>
                </div>
                <div
                  className={`num text-base font-semibold ${
                    snapshot.chain_intact ? "text-[var(--ok)]" : "text-[var(--crit)]"
                  }`}
                >
                  {snapshot.chain_intact ? "Verified" : "Check"}
                </div>
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-hidden">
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
          user.role === "PATIENT"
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
