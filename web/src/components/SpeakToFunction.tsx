"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Mic,
  MicOff,
  Send,
  Volume2,
} from "lucide-react";
import SaathiLogo from "@/components/SaathiLogo";
import { makeOpId, saathiServerApi } from "@/lib/api";
import type { AuthUser, Patient, Snapshot } from "@/types/saathi";

interface SpeakToFunctionProps {
  user: AuthUser;
  snapshot: Snapshot;
  activePatient?: Patient | null;
  onExecuted: (snapshot: Snapshot) => void;
  onNotice?: (status: "OK" | "WARN" | "CRIT" | "INFO", text: string) => void;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onstart: (() => void) | null;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal?: boolean }> }) => void) | null;
  onerror: ((event?: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export default function SpeakToFunction({
  user,
  snapshot,
  activePatient = null,
  onExecuted,
  onNotice,
}: SpeakToFunctionProps) {
  const [open, setOpen] = useState(false);
  const [listening, setListening] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [receipt, setReceipt] = useState<{
    ok: boolean;
    urgent?: boolean;
    text: string;
    tier: string;
    ms: number;
  } | null>(null);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const finalTranscriptRef = useRef<string>("");

  const effectiveRole = useMemo(() => {
    if (user.role === "PATIENT") {
      const isInpatient = Boolean(activePatient?.bed_id || user.bed_id);
      return isInpatient ? "INPATIENT" : "OUTPATIENT";
    }
    return user.role;
  }, [user.role, user.bed_id, activePatient?.bed_id]);

  const rolePills = useMemo(() => {
    switch (effectiveRole) {
      case "DOCTOR":
        return [
          "Call next patient",
          "Delay 15m",
          "Complete current slot",
        ];
      case "INPATIENT":
        return [
          "I need water",
          "Call nurse",
          "Help me sit up",
        ];
      case "OUTPATIENT":
        return [
          "I am on my way",
          "Running 15m late",
          "Check queue status",
        ];
      case "NURSE":
        return [
          "Acknowledge top request",
          "Resolve Bed 102",
          "Check low stock",
        ];
      case "FINANCE":
        return [
          "Check pending bills",
          "Pay all pending salaries",
          "Show net balance",
        ];
      case "STOCK":
        return [
          "Check low stock",
          "Add 50 Paracetamol",
          "Show critical items",
        ];
      case "ADMIN":
      default:
        return [
          "Check low stock",
          "Check pending bills",
          snapshot.cloud_ai_enabled ? "Emergency ER Bay 1" : "Restore Cloud AI",
        ];
    }
  }, [effectiveRole, snapshot.cloud_ai_enabled]);

  const stopPlayback = useCallback(() => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.src = "";
      audioRef.current = null;
    }
  }, []);

  const speakResponse = useCallback(
    (replyText: string, audioBase64?: string | null) => {
      stopPlayback();
      if (audioBase64) {
        try {
          const audio = new Audio(`data:audio/wav;base64,${audioBase64}`);
          audioRef.current = audio;
          audio.play().catch(() => {
            // fallback to browser TTS if autoplay blocked
          });
          return;
        } catch {
          // fallback below
        }
      }
      if (
        typeof window !== "undefined" &&
        "speechSynthesis" in window &&
        replyText.trim()
      ) {
        const utter = new SpeechSynthesisUtterance(replyText);
        utter.lang = "en-IN";
        utter.rate = 1.02;
        window.speechSynthesis.speak(utter);
      }
    },
    [stopPlayback]
  );

  const runVoiceCommand = useCallback(
    async (rawText: string) => {
      const clean = rawText.trim();
      if (!clean) return;
      setExecuting(true);
      const t0 = performance.now();
      try {
        const patId =
          activePatient?.id ??
          user.patient_id ??
          (user.uhid || undefined);
        const docId = user.doctor_id ?? snapshot.doctors[0]?.id ?? 1;
        const res = await saathiServerApi.voiceExecute({
          transcript: clean,
          actor_role: effectiveRole,
          actor_id: user.id,
          patient_id: user.role === "PATIENT" ? patId : undefined,
          doctor_id: user.role === "DOCTOR" || user.role === "ADMIN" ? docId : undefined,
          lang_hint: activePatient?.preferred_lang || "auto",
          speak_reply: true,
          op_id: makeOpId("vcmd"),
        });
        const elapsed = Math.max(1, Math.round(performance.now() - t0));
        if (res.snapshot) {
          onExecuted(res.snapshot);
        }
        const label = res.urgent_bypass
          ? `Urgent Bypass · ${res.summary}`
          : res.ok
            ? `Done · ${res.summary}`
            : res.summary;
        setReceipt({
          ok: res.ok,
          urgent: res.urgent_bypass,
          text: label,
          tier: res.tier,
          ms: elapsed,
        });
        onNotice?.(
          res.urgent_bypass ? "CRIT" : res.ok ? "OK" : "WARN",
          `${label} (${elapsed}ms)`
        );
        speakResponse(res.reply || res.summary, res.audio_base64);
      } catch (err) {
        const elapsed = Math.max(1, Math.round(performance.now() - t0));
        const msg = err instanceof Error ? err.message : "Voice command failed";
        setReceipt({
          ok: false,
          text: msg,
          tier: "ERROR",
          ms: elapsed,
        });
        onNotice?.("CRIT", msg);
      } finally {
        setExecuting(false);
      }
    },
    [
      activePatient?.id,
      activePatient?.preferred_lang,
      effectiveRole,
      onExecuted,
      onNotice,
      snapshot.doctors,
      speakResponse,
      user.doctor_id,
      user.id,
      user.patient_id,
      user.role,
      user.uhid,
    ]
  );

  const toggleListening = useCallback(() => {
    stopPlayback();
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }

    setOpen(true);
    const ctor =
      typeof window !== "undefined"
        ? ((
            window as unknown as {
              SpeechRecognition?: new () => SpeechRecognitionLike;
              webkitSpeechRecognition?: new () => SpeechRecognitionLike;
            }
          ).SpeechRecognition ||
            (
              window as unknown as {
                webkitSpeechRecognition?: new () => SpeechRecognitionLike;
              }
            ).webkitSpeechRecognition)
        : undefined;

    if (!ctor) {
      setReceipt({
        ok: false,
        text: "Browser mic speech API unavailable — type or tap a quick command pill below.",
        tier: "FALLBACK",
        ms: 0,
      });
      return;
    }

    const rec = new ctor();
    recognitionRef.current = rec;
    finalTranscriptRef.current = "";
    rec.lang =
      activePatient?.preferred_lang === "hi"
        ? "hi-IN"
        : activePatient?.preferred_lang === "kn"
          ? "kn-IN"
          : activePatient?.preferred_lang === "te"
            ? "te-IN"
            : "en-IN";
    rec.interimResults = true;
    rec.continuous = false;

    rec.onstart = () => {
      setListening(true);
      setTranscript("");
    };
    rec.onresult = (event) => {
      let combined = "";
      let hasFinal = false;
      for (let i = 0; i < event.results.length; i++) {
        const item = event.results[i];
        combined += item?.[0]?.transcript || "";
        if (item?.isFinal) hasFinal = true;
      }
      setTranscript(combined);
      if (hasFinal) {
        finalTranscriptRef.current = combined.trim();
      }
    };
    rec.onerror = (evt) => {
      setListening(false);
      if (evt?.error === "not-allowed") {
        setReceipt({
          ok: false,
          text: "Mic permission denied — use the text bar or quick pills below.",
          tier: "FALLBACK",
          ms: 0,
        });
      }
    };
    rec.onend = () => {
      setListening(false);
      const spoken = finalTranscriptRef.current.trim();
      if (spoken) {
        finalTranscriptRef.current = "";
        runVoiceCommand(spoken);
      }
    };
    try {
      rec.start();
    } catch {
      setListening(false);
    }
  }, [activePatient?.preferred_lang, listening, runVoiceCommand, stopPlayback]);

  // Global Alt+V shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && e.key.toLowerCase() === "v") {
        e.preventDefault();
        toggleListening();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [toggleListening]);

  return (
    <div className="fixed bottom-12 left-1/2 z-50 flex -translate-x-1/2 flex-col items-center gap-2.5 print:hidden">
      {open && (
        <div className="animate-fade-up w-[540px] max-w-[calc(100vw-2rem)] rounded-2xl border border-[#C6D2C4] bg-[var(--bg-1)]/95 p-4 shadow-[0_24px_60px_-14px_rgba(29,43,33,0.28)] ring-4 ring-[#516B53]/10 backdrop-blur-xl">
          <div className="flex items-center justify-between border-b border-[var(--line)] pb-2.5">
            <div className="flex items-center gap-2.5">
              <SaathiLogo size="sm" showWordmark={false} />
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-editorial text-sm font-semibold text-[var(--text-1)]">
                    SAATHI Voice Command
                  </span>
                  <span className="rounded-full border border-[var(--brand-border)] bg-[var(--brand-soft)] px-2 py-0.5 num text-[10px] font-semibold text-[var(--brand)]">
                    {effectiveRole}
                  </span>
                </div>
                <div className="num text-[10px] text-[var(--text-3)]">
                  Prefer to type or tap? Instant role-scoped actions
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {listening && (
                <div className="flex h-5 items-end gap-0.5 px-1" aria-hidden="true">
                  {[0, 0.12, 0.24, 0.36, 0.18].map((delay, idx) => (
                    <span
                      key={idx}
                      style={{ animationDelay: `${delay}s` }}
                      className={`animate-wave-bar h-4 w-1 rounded-full ${
                        idx % 2 === 0 ? "bg-[#516B53]" : "bg-[#E7A544]"
                      }`}
                    />
                  ))}
                </div>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-full border border-[var(--line)] bg-[var(--bg-2)] p-1.5 text-[var(--text-2)] transition hover:text-[var(--text-1)]"
                title="Minimize command bar"
              >
                <ChevronDown className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Role-Specific 1-Tap Command Pills */}
          <div className="mt-3 flex flex-wrap gap-1.5">
            {rolePills.map((pill) => (
              <button
                key={pill}
                type="button"
                disabled={executing}
                onClick={() => {
                  setTranscript(pill);
                  runVoiceCommand(pill);
                }}
                className="rounded-full border border-[var(--line-strong)] bg-[var(--bg-2)] px-3 py-1 text-[11px] font-medium text-[var(--text-1)] transition hover:border-[var(--brand)] hover:bg-[var(--brand-soft)] hover:text-[var(--brand)] disabled:opacity-50"
              >
                {pill}
              </button>
            ))}
          </div>

          {/* Live Transcript & Text Fallback Input */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              runVoiceCommand(transcript);
            }}
            className="mt-3 flex items-center gap-2"
          >
            <button
              type="button"
              onClick={toggleListening}
              className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border transition ${
                listening ? "saathi-btn-danger animate-pulse" : "saathi-btn-primary"
              }`}
              title={listening ? "Stop listening" : "Start voice command (Alt+V)"}
            >
              {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
            </button>
            <input
              value={transcript}
              onChange={(e) => setTranscript(e.target.value)}
              placeholder={
                listening
                  ? "Listening (EN / HI / KN / TE)..."
                  : "Ask SAATHI or type a command..."
              }
              className="h-10 min-w-0 flex-1 rounded-full border border-[var(--line-strong)] bg-[var(--bg-0)] px-4 text-xs text-[var(--text-1)] placeholder:text-[var(--text-3)] outline-none focus:border-[var(--brand)]"
            />
            <button
              type="submit"
              disabled={executing || !transcript.trim()}
              className="saathi-btn-primary inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full px-4 text-xs font-semibold disabled:opacity-45"
            >
              <Send className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Run</span>
            </button>
          </form>

          {/* Execution Receipt Pill */}
          {receipt && (
            <div
              className={`mt-3 flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-[11px] ${
                receipt.urgent
                  ? "border-[var(--crit-border)] bg-[var(--crit-bg)] text-[var(--crit)]"
                  : receipt.ok
                    ? "border-[var(--ok-border)] bg-[var(--ok-bg)] text-[var(--ok)]"
                    : "border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn)]"
              }`}
            >
              <div className="flex min-w-0 items-center gap-1.5">
                {receipt.urgent ? (
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                ) : receipt.ok ? (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <Volume2 className="h-3.5 w-3.5 shrink-0" />
                )}
                <span className="truncate font-semibold">{receipt.text}</span>
              </div>
              {receipt.ms > 0 && (
                <span className="shrink-0 rounded-full bg-[var(--bg-1)] px-2 py-0.5 num text-[10px] font-semibold">
                  {receipt.ms}ms
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {/* Raycast-Style Floating Idle Pill Dock */}
      <div className="flex flex-wrap items-center justify-center gap-2">
        {!open && receipt && (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="hidden max-w-[270px] items-center gap-1.5 rounded-full border border-[var(--ok-border)] bg-[var(--bg-1)]/95 px-3 py-1.5 text-[11px] font-medium text-[var(--ok)] shadow-md backdrop-blur-md sm:inline-flex"
          >
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{receipt.text}</span>
            {receipt.ms > 0 && (
              <span className="num text-[10px] opacity-75">· {receipt.ms}ms</span>
            )}
          </button>
        )}

        <div className="flex items-center gap-1.5 rounded-full border border-[#C6D2C4] bg-[var(--bg-1)]/92 p-1.5 pr-3 shadow-[0_18px_40px_-14px_rgba(29,43,33,0.28)] ring-2 ring-[#516B53]/10 backdrop-blur-xl">
          <button
            type="button"
            onClick={() => (open ? toggleListening() : setOpen(true))}
            className={`inline-flex h-8 w-8 items-center justify-center rounded-full transition ${
              listening
                ? "saathi-btn-danger animate-pulse"
                : "saathi-btn-primary animate-pulse-beacon"
            }`}
            title="Speak Command (Alt+V)"
          >
            {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="flex items-center gap-2 rounded-full px-1.5 py-0.5 text-left"
          >
            <SaathiLogo size="sm" showWordmark={false} />
            <span className="text-xs font-medium text-[var(--text-2)]">
              {listening ? (
                <span className="font-semibold text-[var(--crit)]">Listening...</span>
              ) : (
                <>
                  Ask SAATHI or press{" "}
                  <kbd className="rounded border border-[var(--line-strong)] bg-[var(--bg-2)] px-1.5 py-0.5 num text-[10px] font-semibold text-[var(--text-1)]">
                    Alt+V
                  </kbd>
                </>
              )}
            </span>
            <span className="hidden rounded-full border border-[var(--brand-border)] bg-[var(--brand-soft)] px-2 py-0.5 num text-[10px] font-semibold text-[var(--brand)] sm:inline">
              {effectiveRole}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
