"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { Mic, MicOff, Send, Square, X } from "lucide-react";
import StatusBadge from "@/components/StatusBadge";
import { useTheme } from "@/lib/theme-context";
import type { AgentMode, SemanticStatus, Snapshot } from "@/types/saathi";

const SaathiMascot3D = dynamic(() => import("@/components/SaathiMascot3D"), {
  ssr: false,
  loading: () => (
    <div className="flex h-full w-full items-center justify-center rounded-xl border border-[var(--line)] bg-[var(--bg-0)] num text-[10px] text-[var(--text-3)]">
      Loading 3D SAATHI...
    </div>
  ),
});

interface VoiceConsoleProps {
  open: boolean;
  snapshot: Snapshot;
  micActive: boolean;
  analyser?: AnalyserNode | null;
  detectedLang: string;
  capabilities: {
    telephony: boolean;
    whatsapp: boolean;
    remote_review: boolean;
    browser_voice: boolean;
    cloud_provider: string;
  } | null;
  onClose: () => void;
  onToggleMic: () => void;
  onSendUtterance: (payload: {
    utterance: string;
    lang: "auto" | "en" | "hi" | "kn" | "te";
    session_id?: string;
    patient_name?: string;
    caregiver_verified?: boolean;
    senior_calm?: boolean;
  }) => Promise<{
    action?: string;
    reply?: string;
    message?: string;
    detected_lang?: string;
    session_id?: string;
    audio_base64?: string | null;
  }>;
  onVoiceListeningChange: (listening: boolean, lang: string) => void;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onstart: (() => void) | null;
  onspeechstart: (() => void) | null;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

const DEMO_UTTERANCES: {
  id: string;
  label: string;
  lang: "auto" | "en" | "hi" | "kn" | "te";
  text: string;
  patient_name?: string;
  caregiver_verified?: boolean;
}[] = [
  {
    id: "hinglish",
    label: "Hinglish Reschedule",
    lang: "hi",
    text: "Doctor, mera slot reschedule karo — traffic jam",
    caregiver_verified: true,
  },
  {
    id: "kannada",
    label: "Kannada New Booking",
    lang: "kn",
    text: "ನನಗೆ ಕಾರ್ಡಿಯಾಲಜಿ ಹೊಸ ಅಪಾಯಿಂಟ್‌ಮೆಂಟ್ ಬುಕ್ ಮಾಡಿ",
    patient_name: "Meenakshi Rao",
  },
  {
    id: "urgent",
    label: "Urgent Chest Pain Bypass",
    lang: "hi",
    text: "Patient ko seene mein dard aur saans nahi aa rahi",
  },
];

export default function VoiceConsole({
  open,
  snapshot,
  micActive,
  analyser = null,
  detectedLang,
  capabilities,
  onClose,
  onToggleMic,
  onSendUtterance,
  onVoiceListeningChange,
}: VoiceConsoleProps) {
  const { theme } = useTheme();
  const [selectedLang, setSelectedLang] = useState<
    "auto" | "en" | "hi" | "kn" | "te"
  >("auto");
  const [seniorCadence, setSeniorCadence] = useState(false);
  const [inputText, setInputText] = useState("");
  const [speechActive, setSpeechActive] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [sessionId, setSessionId] = useState<string | undefined>(undefined);
  const [turns, setTurns] = useState<
    { id: string; role: "USER" | "SAATHI"; status: SemanticStatus; lang: string; text: string }[]
  >([]);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const silenceHoldTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeAudioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    if (!open || !micActive || !analyser) {
      setAudioLevel(0);
      return;
    }

    const bins = new Uint8Array(analyser.frequencyBinCount);
    let rafId = 0;
    let smoothed = 0;

    const sample = () => {
      analyser.getByteFrequencyData(bins);
      let sum = 0;
      const limit = Math.min(bins.length, 48);
      for (let i = 0; i < limit; i++) {
        sum += bins[i];
      }
      const normalized = limit > 0 ? Math.min(1, sum / (limit * 115)) : 0;
      smoothed = smoothed * 0.68 + normalized * 0.32;
      setAudioLevel(smoothed);
      rafId = window.requestAnimationFrame(sample);
    };

    rafId = window.requestAnimationFrame(sample);
    return () => {
      window.cancelAnimationFrame(rafId);
      setAudioLevel(0);
    };
  }, [open, micActive, analyser]);

  const dockedAgentMode = useMemo<AgentMode>(() => {
    if (!snapshot.cloud_ai_enabled) return "KILL_AI_OFFLINE";
    if (
      snapshot.assistance_requests.some(
        (r) => r.status === "DELIVERED" || r.status === "ESCALATED"
      )
    ) {
      return "CAREBRIDGE_ALERT";
    }
    if (speechActive || micActive) return "LISTENING_MULTILINGUAL";
    if (
      snapshot.exceptions.some(
        (e) => e.kind === "WINDOW_DRIFT" && e.status === "OPEN"
      )
    ) {
      return "REPLANNING_QUEUE";
    }
    return "IDLE";
  }, [snapshot, speechActive, micActive]);

  const cancelTtsBargeIn = () => {
    if (activeAudioRef.current) {
      activeAudioRef.current.pause();
      activeAudioRef.current.currentTime = 0;
      activeAudioRef.current = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  };

  const speakReply = (text: string, langTag: string, audioBase64?: string | null) => {
    cancelTtsBargeIn();
    if (audioBase64 && typeof window !== "undefined") {
      try {
        const audio = new Audio(`data:audio/wav;base64,${audioBase64}`);
        activeAudioRef.current = audio;
        audio.onended = () => {
          if (activeAudioRef.current === audio) activeAudioRef.current = null;
        };
        audio.play().catch(() => {
          // Fallback to browser SpeechSynthesis if autoplay blocked
          if ("speechSynthesis" in window) {
            const utter = new SpeechSynthesisUtterance(text);
            utter.rate = seniorCadence ? 0.85 : 1.0;
            window.speechSynthesis.speak(utter);
          }
        });
        return;
      } catch {
        // Fallback below
      }
    }
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = seniorCadence ? 0.85 : 1.0;
    utter.lang = langTag.startsWith("HI")
      ? "hi-IN"
      : langTag.startsWith("KN")
        ? "kn-IN"
        : langTag.startsWith("TE")
          ? "te-IN"
          : "en-IN";
    window.speechSynthesis.speak(utter);
  };

  const submitUtterance = async (
    text: string,
    langOverride?: "auto" | "en" | "hi" | "kn" | "te",
    extra?: { patient_name?: string; caregiver_verified?: boolean }
  ) => {
    const clean = text.trim();
    if (!clean) return;
    cancelTtsBargeIn();

    const useLang = langOverride || selectedLang;
    setTurns((prev) => [
      {
        id: `u-${Date.now()}`,
        role: "USER",
        status: "INFO",
        lang: useLang.toUpperCase(),
        text: clean,
      },
      ...prev,
    ]);

    try {
      const res = await onSendUtterance({
        utterance: clean,
        lang: useLang,
        session_id: sessionId,
        patient_name: extra?.patient_name,
        caregiver_verified: extra?.caregiver_verified,
        senior_calm: seniorCadence,
      });
      if (res.session_id) setSessionId(res.session_id);
      const replyText = res.reply || res.message || "Request logged for ward team.";
      const outLang = res.detected_lang || useLang.toUpperCase();
      const status: SemanticStatus =
        res.action === "URGENT_HUMAN_BYPASS"
          ? "CRIT"
          : res.action === "CAREGIVER_VERIFICATION_REQUIRED"
            ? "WARN"
            : "OK";

      setTurns((prev) => [
        {
          id: `s-${Date.now()}`,
          role: "SAATHI",
          status,
          lang: outLang,
          text: replyText,
        },
        ...prev,
      ]);
      speakReply(replyText, outLang, res.audio_base64);
    } catch (err) {
      setTurns((prev) => [
        {
          id: `e-${Date.now()}`,
          role: "SAATHI",
          status: "CRIT",
          lang: "SYS",
          text: err instanceof Error ? err.message : "Voice pipeline error",
        },
        ...prev,
      ]);
    }
  };

  const toggleBrowserSpeech = () => {
    if (speechActive) {
      recognitionRef.current?.stop();
      setSpeechActive(false);
      onVoiceListeningChange(false, selectedLang.toUpperCase());
      return;
    }

    cancelTtsBargeIn();
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const RecCtor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!RecCtor) {
      setTurns((prev) => [
        {
          id: `warn-${Date.now()}`,
          role: "SAATHI",
          status: "WARN",
          lang: "SYS",
          text: "Browser SpeechRecognition unavailable — use direct text or demo utterance pills below.",
        },
        ...prev,
      ]);
      return;
    }

    const rec = new RecCtor();
    rec.lang =
      selectedLang === "hi"
        ? "hi-IN"
        : selectedLang === "kn"
          ? "kn-IN"
          : selectedLang === "te"
            ? "te-IN"
            : "en-IN";
    rec.interimResults = false;
    rec.continuous = false;

    rec.onstart = () => {
      cancelTtsBargeIn();
      setSpeechActive(true);
      onVoiceListeningChange(true, selectedLang.toUpperCase());
    };
    rec.onspeechstart = () => {
      cancelTtsBargeIn();
    };
    rec.onresult = (evt) => {
      const transcript = evt.results[0]?.[0]?.transcript || "";
      if (silenceHoldTimerRef.current) clearTimeout(silenceHoldTimerRef.current);
      const holdMs = seniorCadence ? 1800 : 250;
      silenceHoldTimerRef.current = setTimeout(() => {
        submitUtterance(transcript);
      }, holdMs);
    };
    rec.onerror = () => {
      setSpeechActive(false);
      onVoiceListeningChange(false, selectedLang.toUpperCase());
    };
    rec.onend = () => {
      setSpeechActive(false);
      onVoiceListeningChange(false, selectedLang.toUpperCase());
    };

    recognitionRef.current = rec;
    try {
      rec.start();
    } catch {
      setSpeechActive(false);
      onVoiceListeningChange(false, selectedLang.toUpperCase());
      setTurns((prev) => [
        {
          id: `warn-${Date.now()}`,
          role: "SAATHI",
          status: "WARN",
          lang: "SYS",
          text: "Microphone speech unavailable — use direct text or demo utterance pills below.",
        },
        ...prev,
      ]);
    }
  };

  useEffect(() => {
    return () => {
      if (silenceHoldTimerRef.current) clearTimeout(silenceHoldTimerRef.current);
      recognitionRef.current?.stop();
      if (activeAudioRef.current) {
        activeAudioRef.current.pause();
        activeAudioRef.current = null;
      }
    };
  }, []);

  if (!open) return null;

  return (
    <section
      aria-label="Universal Access Voice Console"
      className="border-b border-[var(--line)] bg-[var(--bg-1)] px-4 py-3 shadow-[var(--shadow-card)]"
    >
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-[188px_1fr]">
        {/* Docked live reactive 3D Mascot */}
        <div className="relative h-[148px] w-full overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--bg-0)] lg:w-[188px]">
          <SaathiMascot3D
            mode="docked"
            agentMode={dockedAgentMode}
            audioLevel={audioLevel}
            themeMode={theme}
            className="h-full w-full"
          />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between border-t border-[var(--line)] bg-[var(--bg-1)]/95 px-2.5 py-1 num text-[9px] text-[var(--text-2)]">
            <span className="truncate font-medium">{dockedAgentMode.replace(/_/g, " ")}</span>
            <span className="font-semibold text-[var(--brand)]">{detectedLang}</span>
          </div>
        </div>

        <div className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-[var(--text-1)]">
                Voice &amp; Multilingual Reception
              </span>
              <StatusBadge
                status={snapshot.cloud_ai_enabled ? "OK" : "WARN"}
                label={
                  snapshot.cloud_ai_enabled
                    ? `DET: ${detectedLang}`
                    : `LOCAL FALLBACK · ${detectedLang}`
                }
              />
              <span className="rounded-full border border-[var(--line)] bg-[var(--bg-0)] px-2.5 py-0.5 num text-[10px] text-[var(--text-3)]">
                Channel: {capabilities?.browser_voice ? "Browser Voice" : "Text"} + Staffed Handoff
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <select
                aria-label="Voice Language"
                value={selectedLang}
                onChange={(e) =>
                  setSelectedLang(e.target.value as "auto" | "en" | "hi" | "kn" | "te")
                }
                className="h-8 rounded-lg border border-[var(--line-strong)] bg-[var(--bg-2)] px-2.5 num text-[11px] font-medium text-[var(--text-1)] outline-none focus:border-[var(--brand)]"
              >
                <option value="auto">Auto (Code-Switch)</option>
                <option value="en">EN · English</option>
                <option value="hi">HI · हिन्दी</option>
                <option value="kn">KN · ಕನ್ನಡ</option>
                <option value="te">TE · తెలుగు</option>
              </select>

              <button
                type="button"
                onClick={() => setSeniorCadence((v) => !v)}
                className={`h-8 rounded-lg border px-2.5 num text-[11px] font-medium transition ${
                  seniorCadence
                    ? "border-[var(--info-border)] bg-[var(--info-bg)] text-[var(--info)]"
                    : "border-[var(--line)] bg-[var(--bg-0)] text-[var(--text-2)] hover:text-[var(--text-1)]"
                }`}
                title="0.85x TTS cadence + 1800ms end-of-turn hold for elderly callers"
              >
                Senior-Calm {seniorCadence ? "0.85x ON" : "OFF"}
              </button>

              <button
                type="button"
                onClick={onToggleMic}
                className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 num text-[11px] font-medium transition ${
                  micActive
                    ? "border-[var(--ok-border)] bg-[var(--ok-bg)] text-[var(--ok)]"
                    : "border-[var(--line)] bg-[var(--bg-0)] text-[var(--text-2)] hover:text-[var(--text-1)]"
                }`}
              >
                {micActive ? <Mic className="h-3 w-3" /> : <MicOff className="h-3 w-3" />}
                <span>{micActive ? "24-Band ON" : "24-Band Mic"}</span>
              </button>

              <button
                type="button"
                onClick={toggleBrowserSpeech}
                className={`inline-flex h-8 items-center gap-1 rounded-lg px-3 num text-[11px] font-semibold transition ${
                  speechActive
                    ? "border border-[var(--crit-border)] bg-[var(--crit-bg)] text-[var(--crit)]"
                    : "bg-[var(--brand)] text-[var(--brand-ink)] hover:bg-[var(--brand-hover)]"
                }`}
              >
                <Mic className="h-3 w-3" />
                <span>{speechActive ? "Stop Dictation" : "Speak"}</span>
              </button>

              <button
                type="button"
                onClick={cancelTtsBargeIn}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--warn-border)] bg-[var(--warn-bg)] px-2.5 num text-[11px] font-medium text-[var(--warn)]"
                title="Barge-In: interrupt ongoing TTS immediately"
              >
                <Square className="h-2.5 w-2.5" />
                <span>Barge-In</span>
              </button>

              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-[var(--line)] bg-[var(--bg-0)] p-1.5 text-[var(--text-2)] hover:text-[var(--text-1)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="mt-2.5 grid grid-cols-1 gap-2 xl:grid-cols-[1fr_auto]">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                submitUtterance(inputText);
                setInputText("");
              }}
              className="flex gap-1.5"
            >
              <input
                value={inputText}
                onChange={(e) => {
                  cancelTtsBargeIn();
                  setInputText(e.target.value);
                }}
                placeholder="Speak or type in EN / HI / KN / TE / Hinglish..."
                className="h-8 flex-1 rounded-lg border border-[var(--line-strong)] bg-[var(--bg-2)] px-3 text-xs text-[var(--text-1)] placeholder:text-[var(--text-3)] outline-none focus:border-[var(--brand)] focus:bg-[var(--bg-1)]"
              />
              <button
                type="submit"
                className="inline-flex h-8 items-center gap-1 rounded-lg bg-[var(--brand)] px-3.5 text-xs font-semibold text-[var(--brand-ink)] transition hover:bg-[var(--brand-hover)]"
              >
                <Send className="h-3 w-3" />
                <span>Send</span>
              </button>
            </form>

            <div className="flex flex-wrap items-center gap-1.5">
              {DEMO_UTTERANCES.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() =>
                    submitUtterance(d.text, d.lang, {
                      patient_name: d.patient_name,
                      caregiver_verified: d.caregiver_verified,
                    })
                  }
                  className={`h-8 rounded-lg border px-2.5 text-[11px] font-medium transition ${
                    d.id === "urgent"
                      ? "border-[var(--crit-border)] bg-[var(--crit-bg)] text-[var(--crit)]"
                      : "border-[var(--line)] bg-[var(--bg-0)] text-[var(--text-2)] hover:border-[var(--line-strong)] hover:text-[var(--text-1)]"
                  }`}
                >
                  {d.label}
                </button>
              ))}
            </div>
          </div>

          {turns.length > 0 && (
            <div className="mt-2.5 max-h-24 space-y-1.5 overflow-y-auto rounded-lg border border-[var(--line)] bg-[var(--bg-0)] p-2.5">
              {turns.slice(0, 4).map((t) => (
                <div key={t.id} className="flex items-start gap-2 text-[11px]">
                  <StatusBadge status={t.status} label={`${t.role} · ${t.lang}`} />
                  <span className="text-[var(--text-1)]">{t.text}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
