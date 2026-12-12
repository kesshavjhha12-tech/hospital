"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Volume2, Square, Sparkles, Headphones } from "lucide-react";
import { saathiServerApi } from "@/lib/api";
import type { VisitReport } from "@/types/saathi";

type SupportedLang = "en" | "hi" | "kn" | "te";

const LANG_OPTIONS: { code: SupportedLang; label: string; bcp47: string }[] = [
  { code: "en", label: "English", bcp47: "en-IN" },
  { code: "hi", label: "हिन्दी", bcp47: "hi-IN" },
  { code: "kn", label: "ಕನ್ನಡ", bcp47: "kn-IN" },
  { code: "te", label: "తెలుగు", bcp47: "te-IN" },
];

const LOCALIZED_PREFIX: Record<SupportedLang, string> = {
  en: "SAATHI Visit Summary.",
  hi: "साथी डॉक्टर परामर्श सारांश।",
  kn: "ಸಾಥಿ ವೈದ್ಯರ ಭೇಟಿ ಸಾರಾಂಶ.",
  te: "సాథి వైద్యుల సలహా సారాంశం.",
};

function buildReportSpeechText(report: VisitReport, lang: SupportedLang): string {
  const medsText =
    report.medications && report.medications.length > 0
      ? report.medications
          .map((m) => `${m.name} ${m.dosage} ${m.timing} for ${m.duration}`)
          .join("; ")
      : "No new medications listed.";

  const labsText =
    report.ordered_labs && report.ordered_labs.length > 0
      ? `Ordered tests: ${report.ordered_labs.join(", ")}.`
      : "";

  const followUpText = report.follow_up_date
    ? `Follow-up scheduled for ${report.follow_up_date}.`
    : "";

  return [
    LOCALIZED_PREFIX[lang],
    `Doctor: ${report.doctor_name}.`,
    report.chief_complaint ? `Chief complaint: ${report.chief_complaint}.` : "",
    report.assessment_summary
      ? `Assessment: ${report.assessment_summary}.`
      : "",
    report.clinical_notes ? `Notes: ${report.clinical_notes}.` : "",
    `Medications: ${medsText}`,
    report.care_instructions
      ? `Care instructions: ${report.care_instructions}.`
      : "",
    labsText,
    followUpText,
  ]
    .filter(Boolean)
    .join(" ");
}

export default function AudioReportPlayer({
  report,
  defaultLang = "en",
}: {
  report: VisitReport;
  defaultLang?: SupportedLang;
}) {
  const [lang, setLang] = useState<SupportedLang>(defaultLang);
  const [seniorCalm, setSeniorCalm] = useState(true);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [providerLabel, setProviderLabel] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);

  const stopAudio = useCallback(() => {
    if (audioRef.current) {
      try {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
      } catch {
        // ignore audio stop errors
      }
      audioRef.current = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setPlaying(false);
  }, []);

  useEffect(() => {
    return () => {
      stopAudio();
    };
  }, [stopAudio]);

  const speakWithBrowserFallback = useCallback(
    (text: string, targetLang: SupportedLang, calm: boolean) => {
      if (typeof window === "undefined" || !("speechSynthesis" in window)) {
        setErrorMsg("Browser speech playback is unavailable in this session.");
        setPlaying(false);
        return;
      }
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      const bcp =
        LANG_OPTIONS.find((l) => l.code === targetLang)?.bcp47 || "en-IN";
      utter.lang = bcp;
      utter.rate = calm ? 0.85 : 1.0;
      utter.pitch = 1.0;
      utter.onend = () => setPlaying(false);
      utter.onerror = () => setPlaying(false);
      setProviderLabel("Web Speech Fallback");
      setPlaying(true);
      window.speechSynthesis.speak(utter);
    },
    []
  );

  const handleTogglePlay = useCallback(async () => {
    if (playing) {
      stopAudio();
      return;
    }

    setErrorMsg(null);
    setLoading(true);
    const speechText = buildReportSpeechText(report, lang);

    try {
      const res = await saathiServerApi.voiceTts(speechText, lang, seniorCalm);
      if (res.audio_base64) {
        const audio = new Audio(`data:audio/wav;base64,${res.audio_base64}`);
        audio.playbackRate = seniorCalm ? 0.85 : 1.0;
        audio.onended = () => setPlaying(false);
        audio.onerror = () => {
          speakWithBrowserFallback(speechText, lang, seniorCalm);
        };
        audioRef.current = audio;
        setProviderLabel(res.provider || "Sarvam TTS");
        setPlaying(true);
        await audio.play();
      } else {
        speakWithBrowserFallback(speechText, lang, seniorCalm);
      }
    } catch {
      speakWithBrowserFallback(speechText, lang, seniorCalm);
    } finally {
      setLoading(false);
    }
  }, [lang, playing, report, seniorCalm, speakWithBrowserFallback, stopAudio]);

  return (
    <div className="mt-4 rounded-2xl border border-[var(--line)] bg-[var(--bg-2)]/90 p-4 print:hidden">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--brand-border)] bg-[var(--brand-soft)] text-[var(--brand)]">
            <Headphones className="h-4 w-4" />
          </span>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-editorial text-sm font-semibold text-[var(--text-1)]">
                Audio Visit Summary
              </span>
              {playing && (
                <span className="flex h-4 items-end gap-0.5" aria-hidden="true">
                  {[0, 0.14, 0.28, 0.1].map((delay, idx) => (
                    <span
                      key={idx}
                      style={{ animationDelay: `${delay}s` }}
                      className={`animate-wave-bar h-3.5 w-1 rounded-full ${
                        idx % 2 === 0 ? "bg-[#516B53]" : "bg-[#E7A544]"
                      }`}
                    />
                  ))}
                </span>
              )}
            </div>
            <div className="text-[11px] text-[var(--text-3)]">
              {providerLabel
                ? `Engine: ${providerLabel}`
                : "Listen to diagnosis, medications & follow-up"}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-full border border-[var(--line)] bg-[var(--bg-1)] p-0.5">
            {LANG_OPTIONS.map((opt) => (
              <button
                key={opt.code}
                type="button"
                onClick={() => {
                  if (playing) stopAudio();
                  setLang(opt.code);
                }}
                className={`rounded-full px-3 py-1 text-[11px] font-semibold transition ${
                  lang === opt.code
                    ? "bg-[var(--brand)] text-white shadow-sm"
                    : "text-[var(--text-2)] hover:text-[var(--text-1)]"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setSeniorCalm((v) => !v)}
            className={`inline-flex h-8 items-center gap-1 rounded-full border px-3 text-[11px] font-semibold transition ${
              seniorCalm
                ? "border-[#E7A544]/70 bg-[#FAF6EC] text-[#9A6414]"
                : "border-[var(--line)] bg-[var(--bg-1)] text-[var(--text-2)]"
            }`}
            title="Slower, calmer 0.85x narration pace for elderly patients"
          >
            <Sparkles className="h-3 w-3 text-[#E7A544]" />
            <span>Senior-Calm 0.85x</span>
          </button>

          <button
            type="button"
            disabled={loading}
            onClick={handleTogglePlay}
            className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-[11px] font-semibold transition ${
              playing ? "saathi-btn-danger" : "saathi-btn-primary"
            } disabled:opacity-50`}
          >
            {playing ? (
              <>
                <Square className="h-3 w-3" />
                <span>Stop Audio</span>
              </>
            ) : (
              <>
                <Volume2 className="h-3.5 w-3.5" />
                <span>{loading ? "Preparing..." : "Play Summary"}</span>
              </>
            )}
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="mt-2 text-[11px] text-[var(--warn-ink)]">{errorMsg}</div>
      )}
    </div>
  );
}
