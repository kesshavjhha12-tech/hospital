"use client";

import React, { useCallback, useState } from "react";
import {
  BookOpenCheck,
  HandHelping,
  MessageSquare,
  Send,
  Square,
} from "lucide-react";
import { makeOpId, saathiServerApi } from "@/lib/api";
import StatusBadge from "@/components/StatusBadge";
import type { SemanticStatus, Snapshot } from "@/types/saathi";

interface ChatTurn {
  id: string;
  sender: "patient" | "saathi";
  text: string;
  step?: number;
  state?: string;
  boundary?: string;
  citations?: string[];
}

const STEP_LABELS = ["1. Listen & Safety Check", "2. Grounded KB / Slot", "3. Confirmed / Handoff"];

export default function PatientReceptionistDesk({
  patientId,
  patientName,
  onApplySnapshot,
  onNotice,
}: {
  patientId: number;
  patientName: string;
  onApplySnapshot: (next: Snapshot) => void;
  onNotice?: (status: SemanticStatus, text: string) => void;
}) {
  const [input, setInput] = useState("");
  const [lang, setLang] = useState<"auto" | "en" | "hi" | "kn" | "te">("auto");
  const [currentStep, setCurrentStep] = useState(1);
  const [sending, setSending] = useState(false);
  const [turns, setTurns] = useState<ChatTurn[]>([
    {
      id: "welcome",
      sender: "saathi",
      text: `Namaste ${patientName}. Ask about Cardiology/Orthopedics fees, pre-visit prep, booking a slot, or tap "Talk to a person" anytime.`,
      step: 1,
      state: "READY",
      boundary: "DETERMINISTIC_GATE",
      citations: ["SAATHI Hospital Desk · Multi-lingual EN/HI/KN/TE"],
    },
  ]);

  const stopSpeech = useCallback(() => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    onNotice?.("INFO", "Receptionist voice playback stopped (barge-in)");
  }, [onNotice]);

  const submitMessage = async (utterance: string, escalateHuman = false) => {
    const clean = utterance.trim();
    if (!clean && !escalateHuman) return;

    stopSpeech();
    setSending(true);
    const userMsg = escalateHuman
      ? "Please connect me to a human hospital coordinator."
      : clean;

    setTurns((prev) => [
      ...prev,
      { id: `u-${Date.now()}`, sender: "patient", text: userMsg },
    ]);
    if (!escalateHuman) setInput("");

    try {
      const res = await saathiServerApi.receptionistChat({
        utterance: userMsg,
        patient_id: patientId,
        lang,
        escalate_human: escalateHuman,
        op_id: makeOpId("rec"),
      });

      if (res.snapshot) {
        onApplySnapshot(res.snapshot);
      }
      setCurrentStep(res.step || 2);
      setTurns((prev) => [
        ...prev,
        {
          id: `s-${Date.now()}`,
          sender: "saathi",
          text: res.reply,
          step: res.step,
          state: res.state,
          boundary: res.boundary,
          citations: res.kb_citations || [],
        },
      ]);

      onNotice?.(
        res.state === "URGENT_HANDOFF"
          ? "CRIT"
          : escalateHuman
            ? "WARN"
            : "OK",
        res.reply
      );
    } catch (err) {
      onNotice?.(
        "CRIT",
        err instanceof Error ? err.message : "Receptionist request failed"
      );
    } finally {
      setSending(false);
    }
  };

  return (
    <section className="surface-card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--line)] pb-3.5">
        <div>
          <div className="flex items-center gap-2">
            <MessageSquare className="h-4 w-4 text-[var(--brand)]" />
            <h3 className="font-serif text-base font-bold text-[var(--text-1)]">
              24x7 Multilingual Voice & Text Receptionist Desk
            </h3>
          </div>
          <p className="mt-0.5 text-xs text-[var(--text-2)]">
            Grounded strictly in SAATHI fee schedules, preparation policies, and
            Layer-2 Safety Gate.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={stopSpeech}
            className="inline-flex h-8 items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--bg-2)] px-3 text-xs font-semibold text-[var(--text-2)] hover:text-[var(--text-1)]"
          >
            <Square className="h-3 w-3" />
            <span>Interrupt / Stop Voice</span>
          </button>
          <button
            type="button"
            disabled={sending}
            onClick={() => submitMessage("", true)}
            className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--danger)] bg-[var(--danger)] px-3.5 text-xs font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
          >
            <HandHelping className="h-3.5 w-3.5" />
            <span>Talk to a person</span>
          </button>
        </div>
      </div>

      {/* 3-Step Receptionist Tracker */}
      <div className="mt-3 grid grid-cols-3 gap-2">
        {STEP_LABELS.map((label, idx) => {
          const stepNum = idx + 1;
          const active = currentStep >= stepNum;
          return (
            <div
              key={label}
              className={`rounded-xl border px-3 py-1.5 text-[11px] font-semibold ${
                active
                  ? "border-[var(--brand)] bg-[var(--brand-soft)] text-[var(--brand)]"
                  : "border-[var(--line)] bg-[var(--bg-0)] text-[var(--text-3)]"
              }`}
            >
              {label}
            </div>
          );
        })}
      </div>

      {/* Multi-turn Transcript */}
      <div className="mt-3 max-h-60 space-y-2.5 overflow-y-auto rounded-xl border border-[var(--line)] bg-[var(--bg-0)] p-3">
        {turns.map((turn) => (
          <div
            key={turn.id}
            className={`flex flex-col ${
              turn.sender === "patient" ? "items-end" : "items-start"
            }`}
          >
            <div
              className={`max-w-[90%] rounded-2xl px-3.5 py-2 text-xs ${
                turn.sender === "patient"
                  ? "bg-[var(--brand)] text-white"
                  : "border border-[var(--line)] bg-[var(--bg-1)] text-[var(--text-1)]"
              }`}
            >
              <p className="leading-relaxed">{turn.text}</p>
              {turn.sender === "saathi" && turn.citations && turn.citations.length > 0 && (
                <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-[var(--line)] pt-1.5">
                  <BookOpenCheck className="h-3 w-3 text-[var(--brand)]" />
                  {turn.citations.map((c) => (
                    <span
                      key={c}
                      className="rounded-full bg-[var(--bg-2)] px-2 py-0.5 text-[10px] font-medium text-[var(--text-2)]"
                    >
                      {c}
                    </span>
                  ))}
                  {turn.state && (
                    <StatusBadge
                      status={
                        turn.state === "URGENT_HANDOFF"
                          ? "CRIT"
                          : turn.state === "NEEDS_HUMAN"
                            ? "WARN"
                            : "OK"
                      }
                      label={turn.state}
                    />
                  )}
                </div>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Quick Prompts + Input */}
      <div className="mt-3 flex flex-wrap gap-1.5">
        {[
          "What is the Cardiology OPD fee and fasting prep?",
          "Book a follow-up slot in Orthopedics",
          "Where should I report on arrival?",
        ].map((prompt) => (
          <button
            key={prompt}
            type="button"
            disabled={sending}
            onClick={() => submitMessage(prompt)}
            className="rounded-full border border-[var(--line)] bg-[var(--bg-2)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-2)] hover:text-[var(--text-1)]"
          >
            {prompt}
          </button>
        ))}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          submitMessage(input);
        }}
        className="mt-3 flex flex-wrap items-center gap-2"
      >
        <select
          value={lang}
          onChange={(e) =>
            setLang(e.target.value as "auto" | "en" | "hi" | "kn" | "te")
          }
          className="h-9 rounded-full border border-[var(--line-strong)] bg-[var(--bg-2)] px-3 text-xs font-semibold text-[var(--text-1)]"
        >
          <option value="auto">Auto Lang</option>
          <option value="en">EN</option>
          <option value="hi">HI</option>
          <option value="kn">KN</option>
          <option value="te">TE</option>
        </select>
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask about fees, preparation, arrival gate, or booking..."
          className="h-9 min-w-[200px] flex-1 rounded-full border border-[var(--line-strong)] bg-[var(--bg-2)] px-4 text-xs text-[var(--text-1)] outline-none focus:border-[var(--brand)]"
        />
        <button
          type="submit"
          disabled={sending || !input.trim()}
          className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--brand)] px-4 text-xs font-semibold text-white transition hover:bg-[var(--brand-hover)] disabled:opacity-50"
        >
          <Send className="h-3.5 w-3.5" />
          <span>{sending ? "Sending..." : "Ask"}</span>
        </button>
      </form>
    </section>
  );
}
