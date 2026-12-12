"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getWsBase, makeOpId, saathiServerApi } from "@/lib/api";
import { playCritChime } from "@/lib/sound";
import type {
  CrossRoleToast,
  SemanticStatus,
  Snapshot,
  SparkEvent,
} from "@/types/saathi";

export type SaathiWsEventType =
  | "snapshot"
  | "resumed"
  | "request.created"
  | "request.updated"
  | "exception.created"
  | "exception.updated"
  | "appointment.updated"
  | "doctor.updated"
  | "device.heartbeat"
  | "gateway.state"
  | "link.health"
  | "mode.changed"
  | "queue.advanced"
  | "report.published"
  | "patient.updated"
  | "notification.created"
  | "emergency.dispatched"
  | "emergency.updated"
  | "checklist.updated"
  | "finance.updated"
  | "inventory.updated"
  | "receptionist.updated"
  | "tick"
  | "pong";

export interface SaathiWsEnvelope {
  v: 1;
  seq: number;
  ts: string;
  type: SaathiWsEventType;
  op_id: string | null;
  data: {
    snapshot?: Snapshot;
    spark?: SparkEvent | null;
    replan?: { moved: number; total: number } | null;
    server_now?: string;
    gateway?: {
      oled_line1?: string;
      oled_line2?: string;
      oled_line3?: string;
      buzzer_active?: boolean;
    };
  };
}

export interface OpStatusNotice {
  op_id?: string;
  state: "sent" | "confirmed" | "rejected" | "unconfirmed (4s)";
  status: SemanticStatus;
  text: string;
}

export function useSaathiRealtime(options: {
  soundEnabled: boolean;
  inspectorOpen: boolean;
}) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [heldSnapshot, setHeldSnapshot] = useState<Snapshot | null>(null);
  const [heldCount, setHeldCount] = useState(0);
  const [wsStatus, setWsStatus] = useState<"UP" | "DEGRADED" | "DOWN">("DEGRADED");
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [activeSpark, setActiveSpark] = useState<SparkEvent | null>(null);
  const [replanStats, setReplanStats] = useState<{
    moved: number;
    total: number;
  } | null>(null);
  const [capabilities, setCapabilities] = useState<{
    telephony: boolean;
    whatsapp: boolean;
    remote_review: boolean;
    browser_voice: boolean;
    cloud_provider: string;
  } | null>(null);
  const [opNotice, setOpNotice] = useState<OpStatusNotice | null>(null);
  const [toasts, setToasts] = useState<CrossRoleToast[]>([]);
  const [busy, setBusy] = useState(false);
  const [financeRevision, setFinanceRevision] = useState(0);
  const [inventoryRevision, setInventoryRevision] = useState(0);
  const [receptionistRevision, setReceptionistRevision] = useState(0);

  const latestSeqRef = useRef<number>(0);
  const soundEnabledRef = useRef(options.soundEnabled);
  const inspectorOpenRef = useRef(options.inspectorOpen);
  const unconfirmedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    soundEnabledRef.current = options.soundEnabled;
  }, [options.soundEnabled]);

  useEffect(() => {
    inspectorOpenRef.current = options.inspectorOpen;
  }, [options.inspectorOpen]);

  useEffect(() => {
    if (!opNotice || opNotice.state === "sent") return;
    const t = setTimeout(() => setOpNotice(null), 4000);
    return () => clearTimeout(t);
  }, [opNotice]);

  useEffect(() => {
    if (!activeSpark) return;
    const t = setTimeout(() => setActiveSpark(null), 3200);
    return () => clearTimeout(t);
  }, [activeSpark]);

  const pushToast = useCallback((toast: CrossRoleToast) => {
    setToasts((prev) => [toast, ...prev.filter((t) => t.id !== toast.id)].slice(0, 2));
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== toast.id));
    }, 5500);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const applySnapshot = useCallback(
    (
      next: Snapshot,
      fromUserAction = false,
      spark?: SparkEvent | null,
      replan?: { moved: number; total: number } | null
    ) => {
      latestSeqRef.current = next.latest_seq;
      if (spark) setActiveSpark(spark);
      if (replan) setReplanStats(replan);

      if (!fromUserAction && inspectorOpenRef.current) {
        setHeldSnapshot(next);
        setHeldCount((c) => c + 1);
      } else {
        setSnapshot(next);
        setHeldSnapshot(null);
        setHeldCount(0);
      }
    },
    []
  );

  const applyHeldNow = useCallback(() => {
    if (heldSnapshot) {
      setSnapshot(heldSnapshot);
      setHeldSnapshot(null);
      setHeldCount(0);
    }
  }, [heldSnapshot]);

  const syncServerClock = useCallback(async () => {
    try {
      const t0 = performance.now();
      const res = await saathiServerApi.ping();
      const t1 = performance.now();
      const rtt = t1 - t0;
      const srvMs = new Date(res.server_now).getTime();
      setClockOffsetMs(srvMs - (Date.now() - rtt / 2));
    } catch {
      // keep previous offset
    }
  }, []);

  useEffect(() => {
    syncServerClock();
    const id = setInterval(syncServerClock, 15000);
    return () => clearInterval(id);
  }, [syncServerClock]);

  useEffect(() => {
    let closed = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let pingTimer: ReturnType<typeof setInterval> | null = null;
    let fallbackPollTimer: ReturnType<typeof setInterval> | null = null;

    const loadInit = async () => {
      try {
        const [snap, caps] = await Promise.all([
          saathiServerApi.getSnapshot(),
          saathiServerApi.getCapabilities().catch(() => null),
        ]);
        if (!closed) {
          latestSeqRef.current = snap.latest_seq;
          setSnapshot(snap);
          if (caps) setCapabilities(caps);
        }
      } catch (err) {
        if (!closed) {
          setOpNotice({
            state: "rejected",
            status: "CRIT",
            text: `Server error: ${err instanceof Error ? err.message : "offline"}`,
          });
        }
      }
    };

    const connect = () => {
      if (closed) return;
      const sinceParam =
        latestSeqRef.current > 0 ? `?since=${latestSeqRef.current}` : "";
      ws = new WebSocket(`${getWsBase()}/ws${sinceParam}`);

      ws.onopen = () => {
        if (!closed) setWsStatus("UP");
        pingTimer = setInterval(() => {
          if (ws && ws.readyState === WebSocket.OPEN) {
            ws.send("ping");
          }
        }, 12000);
      };

      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data) as Partial<SaathiWsEnvelope> & {
            snapshot?: Snapshot;
            spark?: SparkEvent | null;
            replan?: { moved: number; total: number } | null;
            server_now?: string;
          };

          const evType = msg.type;
          if (evType === "tick") {
            const srvIso = msg.data?.server_now || msg.server_now;
            if (srvIso) {
              setClockOffsetMs(new Date(srvIso).getTime() - Date.now());
            }
            return;
          }
          if (evType === "pong") {
            return;
          }

          const nextSnap = msg.data?.snapshot || msg.snapshot;
          const spark = msg.data?.spark || msg.spark || null;
          const replan = msg.data?.replan || msg.replan || null;

          switch (evType) {
            case "snapshot":
            case "resumed":
            case "request.created":
            case "request.updated":
            case "exception.created":
            case "exception.updated":
            case "appointment.updated":
            case "doctor.updated":
            case "device.heartbeat":
            case "gateway.state":
            case "link.health":
            case "mode.changed":
            case "queue.advanced":
            case "report.published":
            case "patient.updated":
            case "notification.created":
            case "emergency.dispatched":
            case "emergency.updated":
            case "checklist.updated":
            case "finance.updated":
            case "inventory.updated":
            case "receptionist.updated":
            default: {
              if (evType === "finance.updated") {
                setFinanceRevision((n) => n + 1);
              } else if (evType === "inventory.updated") {
                setInventoryRevision((n) => n + 1);
              } else if (evType === "receptionist.updated") {
                setReceptionistRevision((n) => n + 1);
              }
              if (nextSnap) {
                const isNewSeq = (msg.seq ?? 0) > latestSeqRef.current;
                const isLiveType = evType !== "snapshot" && evType !== "resumed";
                const isCritEvent =
                  spark?.severity === "CRIT" ||
                  (evType === "mode.changed" &&
                    nextSnap.agent_mode === "KILL_AI_OFFLINE") ||
                  (evType === "exception.created" &&
                    nextSnap.exceptions[0]?.severity === "CRIT") ||
                  (evType === "request.created" &&
                    (nextSnap.assistance_requests[0]?.status === "ESCALATED" ||
                      Boolean(
                        nextSnap.assistance_requests[0]?.clinical_warning
                      )));
                if (soundEnabledRef.current && isLiveType && isNewSeq && isCritEvent) {
                  playCritChime();
                }
                if (isLiveType && isNewSeq && nextSnap.events?.[0]) {
                  const latestEv = nextSnap.events[0];
                  try {
                    const pl = JSON.parse(latestEv.payload_json || "{}") as Record<string, unknown>;
                    let toastTitle = "";
                    let toastDetail = "";
                    let toastSev: SemanticStatus = "INFO";
                    if (latestEv.event_type === "carebridge.request.created") {
                      const npo = pl.routed_reason === "NURSE NPO";
                      toastTitle = npo
                        ? `Bed ${pl.bed_id} (Fasting) requested ${pl.request_type}`
                        : `Bed ${pl.bed_id} requested ${pl.request_type}`;
                      toastDetail = npo ? "Routed strictly to Nurse Meera" : `Routed to ${pl.assigned_role || "Staff"}`;
                      toastSev = npo ? "CRIT" : "WARN";
                    } else if (latestEv.event_type === "carebridge.request.acknowledged") {
                      toastTitle = `Bed ${pl.bed_id} acknowledged`;
                      toastDetail = `Confirmed via ${pl.ack_origin || "console"}`;
                      toastSev = "INFO";
                    } else if (latestEv.event_type === "carebridge.request.resolved") {
                      toastTitle = `Bed ${pl.bed_id} request resolved`;
                      toastDetail = `Closed by ${latestEv.actor}`;
                      toastSev = "OK";
                    } else if (latestEv.event_type === "onevisit.waitlist.sniped") {
                      toastTitle = `Waitlist Sniper filled slot`;
                      toastDetail = `Assigned to ${pl.assigned_patient || "waitlist patient"}`;
                      toastSev = "OK";
                    } else if (latestEv.event_type === "onevisit.lab.updated") {
                      toastTitle = `Lab Boomerang: ${pl.test || "Diagnostics"}`;
                      toastDetail = `Status ${pl.status || "REPORT_READY"}`;
                      toastSev = "INFO";
                    } else if (latestEv.event_type === "onevisit.doctor.delay") {
                      toastTitle = `${pl.doctor || "Doctor"} pace updated`;
                      toastDetail = Number(pl.delay_mins || 0) > 0 ? `Delayed +${pl.delay_mins}m · ${pl.updated_slots || 0} windows shifted` : "Clinic back on pace";
                      toastSev = Number(pl.delay_mins || 0) > 0 ? "WARN" : "OK";
                    } else if (latestEv.event_type === "onevisit.slot.completed") {
                      toastTitle = `Consult completed`;
                      toastDetail = `${pl.patient || "Patient"} · EWMA ${pl.ewma_consult_mins || "—"}m`;
                      toastSev = "OK";
                    } else if (latestEv.event_type === "queue.advanced") {
                      toastTitle = pl.called_patient
                        ? `Called ${pl.called_patient} to ${pl.room_no || "OPD"}`
                        : `${pl.room_no || "OPD"} queue advanced`;
                      toastDetail = `Notified ${pl.notified_count || 0} waiting/at-home patients`;
                      toastSev = "OK";
                    } else if (latestEv.event_type === "report.published") {
                      toastTitle = `Final report published`;
                      toastDetail = `Sent live to ${pl.patient_name || "Patient"}`;
                      toastSev = "OK";
                    } else if (latestEv.event_type === "patient.updated") {
                      toastTitle = `Patient profile synced`;
                      toastDetail = pl.location
                        ? `Route updated: ${pl.location} (${pl.travel_time_mins}m)`
                        : pl.journey_status === "EN_ROUTE"
                          ? `${pl.patient_name || "Patient"} is En Route (${pl.travel_time_mins || 24}m)`
                          : `${pl.patient_name || "Patient"} care flags updated`;
                      toastSev = "INFO";
                    } else if (latestEv.event_type === "emergency.dispatched") {
                      toastTitle = `EMERGENCY · ${pl.er_bay || "ER Bay 1"}`;
                      toastDetail = `${pl.assigned_doctor || "Doctor"} auto-dispatched (${pl.reason || "Free/Lowest load"})`;
                      toastSev = "CRIT";
                    } else if (latestEv.event_type === "emergency.updated") {
                      toastTitle = `Emergency ${pl.case_code || "ER"} · ${pl.status}`;
                      toastDetail = `${pl.doctor || "Doctor"} · ${pl.er_bay || "ER"}`;
                      toastSev = pl.status === "RESOLVED" ? "OK" : "WARN";
                    } else if (latestEv.event_type === "checklist.updated") {
                      toastTitle = `Pre-visit checklist updated`;
                      toastDetail = pl.wheelchair_carebridge_id
                        ? `Gate wheelchair assistance queued`
                        : `Readiness synced to Doctor chart`;
                      toastSev = "INFO";
                    } else if (latestEv.event_type === "finance.updated") {
                      setFinanceRevision((n) => n + 1);
                      toastTitle = pl.staff_name
                        ? `Salary Paid · ${pl.staff_name}`
                        : `Billing Updated · ${pl.patient_name || "Hospital"}`;
                      toastDetail = pl.payment_method
                        ? `Received ₹${pl.paid_amount_inr || 0} via ${pl.payment_method}`
                        : `Finance ledger synced`;
                      toastSev = "OK";
                    } else if (latestEv.event_type === "inventory.updated") {
                      setInventoryRevision((n) => n + 1);
                      toastTitle = `Stock Updated · ${pl.name || pl.sku}`;
                      toastDetail = `${pl.quantity_left ?? 0} remaining (${String(pl.stock_status || "IN_STOCK").replace(/_/g, " ")})`;
                      toastSev =
                        pl.stock_status === "OUT_OF_STOCK"
                          ? "CRIT"
                          : pl.stock_status === "LOW_STOCK"
                            ? "WARN"
                            : "INFO";
                    } else if (latestEv.event_type === "mode.changed") {
                      const on = Boolean(pl.cloud_ai_enabled);
                      toastTitle = on ? "Cloud AI Restored" : "Local Mode Active";
                      toastDetail = on ? "NLU & Waitlist Sniper online" : "Hardware & Layer-2 Safety active";
                      toastSev = on ? "OK" : "CRIT";
                    }
                    if (toastTitle) {
                      pushToast({
                        id: `${latestEv.seq}-${latestEv.event_type}`,
                        title: toastTitle,
                        detail: toastDetail,
                        severity: toastSev,
                        ts: latestEv.ts,
                      });
                    }
                  } catch {
                    // ignore non-json payload
                  }
                }
                applySnapshot(nextSnap, false, spark, replan);
              }
              break;
            }
          }
        } catch {
          // ignore malformed frames
        }
      };

      ws.onclose = () => {
        if (!closed) {
          setWsStatus("DEGRADED");
          if (pingTimer) clearInterval(pingTimer);
          reconnectTimer = setTimeout(connect, 2000);
        }
      };

      ws.onerror = () => ws?.close();
    };

    loadInit().then(connect);

    // Fallback HTTP snapshot refresh when WebSockets are unavailable (e.g., serverless deployment)
    fallbackPollTimer = setInterval(async () => {
      if (closed) return;
      if (ws && ws.readyState === WebSocket.OPEN) return;
      try {
        const snap = await saathiServerApi.getSnapshot();
        if (!closed && snap.latest_seq >= latestSeqRef.current) {
          applySnapshot(snap, false);
        }
      } catch {
        // ignore transient poll failures
      }
    }, 4500);

    return () => {
      closed = true;
      if (pingTimer) clearInterval(pingTimer);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (fallbackPollTimer) clearInterval(fallbackPollTimer);
      ws?.close();
    };
  }, [applySnapshot, pushToast]);

  const execOp = useCallback(
    async <T extends { snapshot?: Snapshot; replan?: { moved: number; total: number } }>(
      label: string,
      fn: (opId: string) => Promise<T>,
      statusOnOk: SemanticStatus = "OK"
    ) => {
      const opId = makeOpId();
      setBusy(true);
      setOpNotice({
        op_id: opId,
        state: "sent",
        status: "INFO",
        text: `sent: ${label} [${opId.slice(0, 10)}]`,
      });

      if (unconfirmedTimerRef.current) clearTimeout(unconfirmedTimerRef.current);
      unconfirmedTimerRef.current = setTimeout(() => {
        setOpNotice((curr) =>
          curr && curr.op_id === opId && curr.state === "sent"
            ? {
                op_id: opId,
                state: "unconfirmed (4s)",
                status: "WARN",
                text: `unconfirmed (4s): ${label}`,
              }
            : curr
        );
      }, 4000);

      try {
        const res = await fn(opId);
        if (unconfirmedTimerRef.current) clearTimeout(unconfirmedTimerRef.current);
        if (res.snapshot) {
          applySnapshot(res.snapshot, true, null, res.replan || null);
        }
        setOpNotice({
          op_id: opId,
          state: "confirmed",
          status: statusOnOk,
          text: `confirmed: ${label}`,
        });
      } catch (err) {
        if (unconfirmedTimerRef.current) clearTimeout(unconfirmedTimerRef.current);
        setOpNotice({
          op_id: opId,
          state: "rejected",
          status: "CRIT",
          text: `rejected (${label}): ${
            err instanceof Error ? err.message : "Error"
          }`,
        });
      } finally {
        setBusy(false);
      }
    },
    [applySnapshot]
  );

  const showNotice = useCallback((status: SemanticStatus, text: string) => {
    setOpNotice({ state: "rejected", status, text });
  }, []);

  return {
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
  };
}
