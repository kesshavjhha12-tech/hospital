"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { AnimatePresence, motion } from "framer-motion";
import {
  Activity,
  BellRing,
  CalendarClock,
  Cpu,
  ShieldAlert,
} from "lucide-react";

import CareBridgeView from "@/components/CareBridgeView";
import DeviceAuditView from "@/components/DeviceAuditView";
import OneVisitView from "@/components/OneVisitView";
import TopControlBar from "@/components/TopControlBar";
import { getWsBase, saathiApi } from "@/lib/api";
import type { LiveEvent, OpdSlot, Snapshot } from "@/types/saathi";

const Saathi3DScene = dynamic(() => import("@/components/Saathi3DScene"), {
  ssr: false,
  loading: () => (
    <div className="flex h-[430px] w-full items-center justify-center rounded-2xl border border-white/10 bg-[#05080E]">
      <div className="flex items-center gap-3 font-mono text-xs text-cyan-300">
        <span className="h-2.5 w-2.5 animate-ping rounded-full bg-cyan-400" />
        Initializing SAATHI 3D WebGL Spatial Twin...
      </div>
    </div>
  ),
});

type ActiveTab = "onevisit" | "carebridge" | "devices";

export default function CommandCenterPage() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [activeTab, setActiveTab] = useState<ActiveTab>("onevisit");
  const [wsConnected, setWsConnected] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [toast, setToast] = useState<{
    tone: "info" | "warn" | "error";
    text: string;
  } | null>(null);
  const [activePulse, setActivePulse] = useState<LiveEvent | null>(null);

  // Microphone Audio Reactivity for 3D Neural Orb
  const [micActive, setMicActive] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const micStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const bed102ReqIdRef = useRef<string>("sim-bed102-water-01");

  const showToast = useCallback(
    (tone: "info" | "warn" | "error", text: string) => {
      setToast({ tone, text });
    },
    []
  );

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  const applySnapshot = useCallback((next: Snapshot, event?: LiveEvent | null) => {
    setSnapshot(next);
    const pulseEvent = event || next.last_event;
    if (pulseEvent) {
      setActivePulse(pulseEvent);
    }
  }, []);

  // Auto-clear 3D arc pulse after 4.5 seconds
  useEffect(() => {
    if (!activePulse) return;
    const timer = setTimeout(() => setActivePulse(null), 4500);
    return () => clearTimeout(timer);
  }, [activePulse]);

  // Initial fetch + WebSocket live updates
  useEffect(() => {
    let cancelled = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let pingTimer: ReturnType<typeof setInterval> | null = null;

    const fetchInitial = async () => {
      try {
        const data = await saathiApi.getSnapshot();
        if (!cancelled) applySnapshot(data);
      } catch (err) {
        if (!cancelled) {
          showToast(
            "error",
            `Backend unreachable: ${err instanceof Error ? err.message : "Failed to load"}`
          );
        }
      }
    };

    const connectWs = () => {
      if (cancelled) return;
      try {
        ws = new WebSocket(`${getWsBase()}/ws/events`);
        ws.onopen = () => {
          if (!cancelled) setWsConnected(true);
          pingTimer = setInterval(() => {
            if (ws && ws.readyState === WebSocket.OPEN) {
              ws.send("ping");
            }
          }, 15000);
        };
        ws.onmessage = (msg) => {
          if (msg.data === "pong") return;
          try {
            const parsed = JSON.parse(msg.data);
            if (parsed.snapshot && !cancelled) {
              applySnapshot(parsed.snapshot, parsed.event);
            }
          } catch {
            // ignore non-JSON frames
          }
        };
        ws.onclose = () => {
          if (!cancelled) {
            setWsConnected(false);
            if (pingTimer) clearInterval(pingTimer);
            reconnectTimer = setTimeout(connectWs, 2500);
          }
        };
        ws.onerror = () => {
          ws?.close();
        };
      } catch {
        reconnectTimer = setTimeout(connectWs, 3000);
      }
    };

    fetchInitial();
    connectWs();

    return () => {
      cancelled = true;
      if (pingTimer) clearInterval(pingTimer);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [applySnapshot, showToast]);

  // Web Audio API mic loop
  const toggleMic = async () => {
    if (micActive) {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      micStreamRef.current?.getTracks().forEach((t) => t.stop());
      await audioCtxRef.current?.close();
      micStreamRef.current = null;
      audioCtxRef.current = null;
      setMicActive(false);
      setAudioLevel(0);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const ctx = new AudioContext();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);

      micStreamRef.current = stream;
      audioCtxRef.current = ctx;
      setMicActive(true);

      const buffer = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        analyser.getByteFrequencyData(buffer);
        const avg = buffer.reduce((acc, v) => acc + v, 0) / buffer.length;
        setAudioLevel(Math.min(1, avg / 95));
        rafRef.current = requestAnimationFrame(tick);
      };
      tick();
    } catch {
      showToast(
        "warn",
        "Microphone permission unavailable — 3D Orb stays driven by live hospital telemetry."
      );
    }
  };

  useEffect(() => {
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      micStreamRef.current?.getTracks().forEach((t) => t.stop());
      audioCtxRef.current?.close();
    };
  }, []);

  const runAction = async (key: string, fn: () => Promise<void>) => {
    setBusyAction(key);
    try {
      await fn();
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : "Action failed");
    } finally {
      setBusyAction(null);
    }
  };

  // Simulation Handlers
  const handleSimDoctorDelay = () =>
    runAction("sim_delay", async () => {
      if (!snapshot) return;
      const doc = snapshot.doctors[0];
      const nextStatus = doc.status === "DELAYED" ? "AVAILABLE" : "DELAYED";
      const nextDelay = doc.status === "DELAYED" ? 0 : 20;
      const res = await saathiApi.doctorDelay({
        doctor_id: doc.id,
        delay_mins: nextDelay,
        status: nextStatus,
        reason: "Emergency cath-lab consult overrun",
      });
      applySnapshot(res.snapshot);
      showToast(
        "info",
        nextDelay > 0
          ? `${doc.name} marked +20m DELAYED — Smart Leave-Home windows updated.`
          : `${doc.name} restored to AVAILABLE.`
      );
    });

  const handleSimCancelSnipe = () =>
    runAction("sim_snipe", async () => {
      if (!snapshot) return;
      // Prefer a BOOKED slot whose department has a WAITING waitlist patient
      const waitingDepts = new Set(
        snapshot.waitlist
          .filter((w) => w.status === "WAITING")
          .map((w) => w.department)
      );
      const targetSlot =
        snapshot.opd_slots.find(
          (s) =>
            s.status === "BOOKED" &&
            s.department &&
            waitingDepts.has(s.department)
        ) || snapshot.opd_slots.find((s) => s.status === "BOOKED");

      if (!targetSlot) {
        showToast("warn", "No BOOKED slot available to cancel.");
        return;
      }

      const res = await saathiApi.cancelAndSnipe({
        slot_id: targetSlot.id,
        reason: "Simulated patient cancellation",
        max_travel_window_mins: 35,
      });
      applySnapshot(res.snapshot);
      setActiveTab("onevisit");
      showToast(
        "info",
        res.assigned_patient
          ? `Waitlist Sniper matched ${res.assigned_patient} into ${targetSlot.room_no}!`
          : `Slot ${targetSlot.room_no} @ ${targetSlot.slot_time} opened.`
      );
    });

  const handleSimLabReady = () =>
    runAction("sim_lab", async () => {
      if (!snapshot) return;
      const pendingLab =
        snapshot.lab_orders.find((l) => l.status !== "REPORT_READY") ||
        snapshot.lab_orders[0];
      if (!pendingLab) return;

      const res = await saathiApi.labUpdate({
        lab_order_id: pendingLab.id,
        status: "REPORT_READY",
        estimated_ready_mins: 0,
      });
      applySnapshot(res.snapshot);
      setActiveTab("onevisit");
      showToast(
        "info",
        res.boomerang_slot_id
          ? `Lab Boomerang injected fast-track slot #${res.boomerang_slot_id} for ${pendingLab.patient_name}.`
          : `Lab order ${pendingLab.test_name} marked REPORT_READY.`
      );
    });

  const handleSimBed102Water = () =>
    runAction("sim_bed102", async () => {
      const res = await saathiApi.carebridgeRequest({
        request_id: bed102ReqIdRef.current,
        bed_id: "102",
        request_type: "WATER",
        source: "PHYSICAL_BUTTON",
        notes: "Physical bedside press from Patient_Controller_01",
      });
      applySnapshot(res.snapshot);
      setActiveTab("carebridge");
      showToast(
        "warn",
        res.deduplicated
          ? `Idempotent dedup: Bed 102 WATER press retry #${res.retry_count} (no duplicate row).`
          : `Bed 102 WATER routed to ${res.assigned_role} (${res.clinical_warning}).`
      );
    });

  const handleSimUrgentVoice = () =>
    runAction("sim_urgent", async () => {
      const res = await saathiApi.safetyIntentCheck({
        utterance: "Patient in Bed 104 reports severe chest pain and breathlessness",
        bed_id: "104",
        lang: "en",
      });
      if (res.snapshot) applySnapshot(res.snapshot);
      setActiveTab("carebridge");
      showToast("error", res.message);
    });

  if (!snapshot) {
    return (
      <main className="mx-auto flex min-h-screen max-w-7xl items-center justify-center p-6">
        <div className="surgical-glass flex items-center gap-3 rounded-2xl px-6 py-4 font-mono text-sm text-cyan-300">
          <Activity className="h-5 w-5 animate-spin" />
          <span>Connecting to SAATHI Hospital Kernel...</span>
        </div>
      </main>
    );
  }

  const pendingCarebridgeCount = snapshot.assistance_requests.filter(
    (r) => r.status === "DELIVERED" || r.status === "ESCALATED"
  ).length;
  const openSlotCount = snapshot.opd_slots.filter(
    (s) => s.status === "OPEN"
  ).length;

  return (
    <main className="mx-auto max-w-[1440px] space-y-5 px-4 py-5 sm:px-6">
      <TopControlBar
        snapshot={snapshot}
        wsConnected={wsConnected}
        micActive={micActive}
        busyAction={busyAction}
        onToggleMic={toggleMic}
        onToggleKillAi={() =>
          runAction("kill_ai", async () => {
            const res = await saathiApi.toggleKillAi(!snapshot.kill_ai_mode);
            applySnapshot(res.snapshot);
            showToast(
              res.kill_ai_mode ? "error" : "info",
              res.kill_ai_mode
                ? "Kill-AI Active: Cloud AI severed. CareBridge & Layer-2 Safety remain operational locally."
                : "Cloud AI coordination restored."
            );
          })
        }
        onResetDemo={() =>
          runAction("reset", async () => {
            bed102ReqIdRef.current = `sim-bed102-${Math.random().toString(36).slice(2, 6)}`;
            const res = await saathiApi.resetDemo();
            applySnapshot(res.snapshot);
            showToast("info", "Hospital twin reset to clean baseline.");
          })
        }
        onSimDoctorDelay={handleSimDoctorDelay}
        onSimCancelSnipe={handleSimCancelSnipe}
        onSimLabReady={handleSimLabReady}
        onSimBed102Water={handleSimBed102Water}
        onSimUrgentVoice={handleSimUrgentVoice}
      />

      {/* Toast Notification */}
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className={`flex items-center gap-2.5 rounded-xl border px-4 py-2.5 text-xs font-medium backdrop-blur-xl ${
              toast.tone === "error"
                ? "border-red-500/50 bg-red-950/60 text-red-100"
                : toast.tone === "warn"
                  ? "border-amber-400/50 bg-amber-950/60 text-amber-100"
                  : "border-cyan-400/40 bg-cyan-950/60 text-cyan-100"
            }`}
          >
            <ShieldAlert className="h-4 w-4 shrink-0" />
            <span>{toast.text}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Interactive 3D WebGL Centerpiece */}
      <Saathi3DScene
        snapshot={snapshot}
        audioLevel={audioLevel}
        activePulse={activePulse}
      />

      {/* 3 Switchable Command Center Views */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="surgical-glass inline-flex flex-wrap gap-1.5 rounded-xl p-1.5">
          {[
            {
              id: "onevisit" as ActiveTab,
              label: "Appointments & Exceptions (OneVisit)",
              badge: `${openSlotCount} OPEN`,
              icon: CalendarClock,
            },
            {
              id: "carebridge" as ActiveTab,
              label: "Assistance Queue & Acknowledgments (CareBridge)",
              badge:
                pendingCarebridgeCount > 0
                  ? `${pendingCarebridgeCount} ACTIVE`
                  : "CLEAR",
              icon: BellRing,
            },
            {
              id: "devices" as ActiveTab,
              label: "Device Status & Audit",
              badge: `${snapshot.device_bindings.length} NODES`,
              icon: Cpu,
            },
          ].map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`relative flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-medium transition ${
                  isActive
                    ? "text-white"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                {isActive && (
                  <motion.div
                    layoutId="saathi-tab-pill"
                    className="absolute inset-0 rounded-lg border border-cyan-400/35 bg-cyan-500/15"
                    transition={{ type: "spring", stiffness: 360, damping: 30 }}
                  />
                )}
                <Icon className="relative z-10 h-3.5 w-3.5 text-cyan-400" />
                <span className="relative z-10">{tab.label}</span>
                <span className="relative z-10 rounded bg-black/40 px-1.5 py-0.5 font-mono text-[10px] text-cyan-200">
                  {tab.badge}
                </span>
              </button>
            );
          })}
        </div>

        {/* Monospace KPI Summary */}
        <div className="flex items-center gap-4 font-mono text-[11px] text-slate-400">
          <span>
            SLOTS:{" "}
            <strong className="text-slate-100">{snapshot.opd_slots.length}</strong>
          </span>
          <span>
            WAITLIST:{" "}
            <strong className="text-teal-300">
              {snapshot.waitlist.filter((w) => w.status === "WAITING").length}
            </strong>
          </span>
          <span>
            CAREBRIDGE:{" "}
            <strong className="text-amber-300">
              {snapshot.assistance_requests.length}
            </strong>
          </span>
          <span>
            AUDIT:{" "}
            <strong className="text-cyan-300">
              {snapshot.audit_logs.length}
            </strong>
          </span>
        </div>
      </div>

      {/* Active View Panel */}
      <section>
        {activeTab === "onevisit" && (
          <OneVisitView
            snapshot={snapshot}
            busyAction={busyAction}
            onBookAtomic={(slot: OpdSlot, patientId: number, travelMins: number) =>
              runAction(`book_${slot.id}`, async () => {
                const res = await saathiApi.bookAtomic({
                  slot_id: slot.id,
                  patient_id: patientId,
                  visit_type: "NEW",
                  patient_travel_mins: travelMins,
                  expected_version: slot.version,
                });
                applySnapshot(res.snapshot);
                showToast(
                  "info",
                  `Atomic booking confirmed for ${slot.room_no} @ ${slot.slot_time}.`
                );
              })
            }
            onCancelAndSnipe={(slotId: number) =>
              runAction(`snipe_${slotId}`, async () => {
                const res = await saathiApi.cancelAndSnipe({
                  slot_id: slotId,
                  max_travel_window_mins: 35,
                });
                applySnapshot(res.snapshot);
                showToast(
                  "info",
                  res.assigned_patient
                    ? `Waitlist Sniper filled cancelled slot with ${res.assigned_patient}.`
                    : `Slot cancelled and opened.`
                );
              })
            }
            onDoctorDelay={(doctorId, delayMins, status) =>
              runAction(`doc_${doctorId}`, async () => {
                const res = await saathiApi.doctorDelay({
                  doctor_id: doctorId,
                  delay_mins: delayMins,
                  status,
                });
                applySnapshot(res.snapshot);
                showToast("info", `Doctor schedule status updated to ${status}.`);
              })
            }
            onLabReportReady={(labOrderId) =>
              runAction(`lab_${labOrderId}`, async () => {
                const res = await saathiApi.labUpdate({
                  lab_order_id: labOrderId,
                  status: "REPORT_READY",
                });
                applySnapshot(res.snapshot);
                showToast(
                  "info",
                  res.boomerang_slot_id
                    ? `Lab Boomerang fast-track slot #${res.boomerang_slot_id} injected.`
                    : "Lab order marked REPORT_READY."
                );
              })
            }
          />
        )}

        {activeTab === "carebridge" && (
          <CareBridgeView
            snapshot={snapshot}
            busyAction={busyAction}
            onAcknowledge={(id) =>
              runAction(`ack_${id}`, async () => {
                const res = await saathiApi.acknowledgeRequest(id);
                applySnapshot(res.snapshot);
                showToast(
                  "info",
                  `Acknowledged! Serial command sent: ${res.serial_tx}`
                );
              })
            }
            onResolve={(id) =>
              runAction(`res_${id}`, async () => {
                const res = await saathiApi.resolveRequest(id);
                applySnapshot(res.snapshot);
                showToast("info", `CareBridge request #${id.slice(0, 8)} resolved.`);
              })
            }
            onCreateRequest={(payload) =>
              runAction("cb_create", async () => {
                const res = await saathiApi.carebridgeRequest(payload);
                applySnapshot(res.snapshot);
                showToast(
                  res.clinical_warning ? "warn" : "info",
                  res.deduplicated
                    ? `Deduplicated duplicate press -> retry #${res.retry_count}`
                    : `Created Bed ${payload.bed_id} request -> ${res.assigned_role}${
                        res.clinical_warning ? ` (${res.clinical_warning})` : ""
                      }`
                );
              })
            }
            onSafetyCheck={(payload) =>
              runAction("safety_check", async () => {
                const res = await saathiApi.safetyIntentCheck(payload);
                if (res.snapshot) applySnapshot(res.snapshot);
                showToast(
                  res.bypass_to_human ? "error" : "info",
                  res.message
                );
              })
            }
          />
        )}

        {activeTab === "devices" && (
          <DeviceAuditView
            snapshot={snapshot}
            busyAction={busyAction}
            onRebindBed={(payload) =>
              runAction("rebind", async () => {
                const res = await saathiApi.rebindBed(payload);
                applySnapshot(res.snapshot);
                showToast(
                  "info",
                  `Rebound ${res.device_id} safely to Bed ${res.bed_id}.`
                );
              })
            }
          />
        )}
      </section>
    </main>
  );
}
