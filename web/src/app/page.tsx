"use client";

import React, { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { ArrowRight, Check, Mic, Moon, Plus, Radio, ShieldCheck, Sun } from "lucide-react";
import { buildApiUrl } from "@/lib/api";
import { useTheme } from "@/lib/theme-context";

const SaathiMascot3D = dynamic(() => import("@/components/SaathiMascot3D"), {
  ssr: false,
  loading: () => (
    <div className="flex h-full w-full items-center justify-center bg-[var(--bg-0)] num text-xs text-[var(--text-3)]">
      Initializing SAATHI 3D Studio Canvas...
    </div>
  ),
});

export default function LandingPage() {
  const { theme, toggleTheme } = useTheme();
  const [scrollProgress, setScrollProgress] = useState(0);
  const [backendStatus, setBackendStatus] = useState<
    "CHECKING" | "ONLINE" | "OFFLINE_READY"
  >("CHECKING");

  useEffect(() => {
    let cancelled = false;
    fetch(buildApiUrl("/api/health"), { cache: "no-store" })
      .then((r) => (r.ok ? "ONLINE" : "OFFLINE_READY"))
      .catch(() => "OFFLINE_READY" as const)
      .then((state) => {
        if (!cancelled) setBackendStatus(state);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let rafId = 0;
    const updateScroll = () => {
      const docHeight =
        document.documentElement.scrollHeight - window.innerHeight;
      const ratio = docHeight > 0 ? window.scrollY / docHeight : 0;
      setScrollProgress(Math.max(0, Math.min(1, ratio)));
    };
    const onScroll = () => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(updateScroll);
    };
    updateScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <div className="relative min-h-screen bg-[var(--bg-0)] text-[var(--text-1)]">
      {/* Subtle 6% opacity sage/teal ambient washes */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0"
        style={{
          background:
            "radial-gradient(circle at 18% 15%, rgba(14, 107, 107, 0.06), transparent 46%), radial-gradient(circle at 82% 72%, rgba(5, 150, 105, 0.05), transparent 48%)",
        }}
      />

      {/* Sticky Translucent Navbar (56px) */}
      <header className="sticky top-0 z-40 flex h-[56px] w-full items-center justify-between border-b border-[var(--line)] bg-[var(--bg-1)]/85 px-6 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--brand-border)] bg-[var(--brand-soft)] text-[var(--brand)]">
              <Plus className="h-4 w-4 stroke-[2.5]" />
            </span>
            <div className="flex items-baseline gap-2">
              <span className="num text-sm font-bold tracking-wider text-[var(--text-1)]">
                SAATHI
              </span>
              <span className="hidden text-xs text-[var(--text-3)] sm:inline">
                Hospital Coordination System
              </span>
            </div>
          </div>

          <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--bg-0)] px-2.5 py-0.5 num text-[11px] font-medium text-[var(--text-2)]">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                backendStatus === "ONLINE"
                  ? "bg-[var(--ok-dot)]"
                  : "bg-[var(--warn-dot)]"
              }`}
            />
            {backendStatus === "ONLINE" ? "Ward 2 Online" : "Offline Ready"}
          </span>
        </div>

        <nav className="hidden items-center gap-7 text-xs font-medium text-[var(--text-2)] md:flex">
          <a href="#onevisit" className="transition hover:text-[var(--brand)]">
            OneVisit
          </a>
          <a href="#carebridge" className="transition hover:text-[var(--brand)]">
            CareBridge
          </a>
          <a href="#voice" className="transition hover:text-[var(--brand)]">
            Voice &amp; Hardware
          </a>
        </nav>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={toggleTheme}
            className="inline-flex h-9 items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--bg-2)] px-3 text-xs font-medium text-[var(--text-1)] transition hover:border-[var(--line-strong)]"
            title="Toggle Clinical Daylight / Night Shift Theme"
          >
            {theme === "light" ? (
              <Sun className="h-3.5 w-3.5 text-[#D97706]" />
            ) : (
              <Moon className="h-3.5 w-3.5 text-[#5B9DF0]" />
            )}
            <span className="hidden sm:inline">
              {theme === "light" ? "Light" : "Dark"}
            </span>
          </button>

          <Link
            href="/login"
            className="hidden h-9 items-center rounded-lg border border-[var(--line-strong)] bg-[var(--bg-1)] px-3.5 text-xs font-medium text-[var(--text-1)] transition hover:bg-[var(--bg-2)] sm:inline-flex"
          >
            Role Sign-In
          </Link>

          <Link
            href="/console"
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[var(--brand)] px-4 text-xs font-semibold text-[var(--brand-ink)] transition hover:bg-[var(--brand-hover)]"
          >
            <span>Open Command Center</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </header>

      {/* Sticky Transparent 3D Mascot Canvas */}
      <div className="pointer-events-none fixed inset-x-0 top-[56px] bottom-0 z-0">
        <SaathiMascot3D
          mode="scroll"
          scrollProgress={scrollProgress}
          themeMode={theme}
        />
      </div>

      {/* 4 Full-Height Scroll Chapters */}
      <div className="pointer-events-none relative z-10 mx-auto max-w-6xl px-6">
        <section className="flex min-h-[calc(100vh-56px)] flex-col justify-between py-14">
          <div className="max-w-2xl pt-2">
            <div className="inline-flex items-center gap-2 rounded-full border border-[var(--brand-border)] bg-[var(--brand-soft)] px-3 py-1 num text-[11px] font-medium text-[var(--brand)]">
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--brand)]" />
              <span>CODERED 2026 · Clinical Logistics &amp; Bedside Telemetry</span>
            </div>

            <h1 className="mt-5 text-4xl font-semibold tracking-tight text-[var(--text-1)] sm:text-5xl sm:leading-[1.12]">
              Calm, continuous coordination for every hospital visit.
            </h1>

            <p className="mt-4 max-w-xl text-base leading-relaxed text-[var(--text-2)]">
              Multilingual voice intake, live outpatient arrival timing, and
              offline-resilient bedside assistance—built strictly for hospital
              coordination, never clinical diagnosis.
            </p>

            <div className="pointer-events-auto mt-8 flex flex-wrap items-center gap-3">
              <Link
                href="/console"
                className="inline-flex h-11 items-center gap-2 rounded-lg bg-[var(--brand)] px-5 text-sm font-semibold text-[var(--brand-ink)] shadow-sm transition hover:bg-[var(--brand-hover)]"
              >
                <span>Launch Command Center</span>
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                href="/login"
                className="inline-flex h-11 items-center gap-2 rounded-lg border border-[var(--line-strong)] bg-[var(--bg-1)] px-5 text-sm font-medium text-[var(--text-1)] shadow-sm transition hover:bg-[var(--bg-2)]"
              >
                <span>Demo Role Sign-In</span>
              </Link>
              <Link
                href="/console?voice=1"
                className="inline-flex h-11 items-center gap-2 rounded-lg border border-[var(--line-strong)] bg-[var(--bg-1)] px-5 text-sm font-medium text-[var(--text-1)] shadow-sm transition hover:bg-[var(--bg-2)]"
              >
                <Mic className="h-4 w-4 text-[var(--brand)]" />
                <span>Try Voice Receptionist</span>
              </Link>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pb-4">
            {[
              "EN · HI · KN · TE",
              "Offline ESP-NOW Hardware",
              "Zero Clinical Guesswork",
              "55-Scenario Verified",
            ].map((pill) => (
              <span
                key={pill}
                className="rounded-full border border-[var(--line)] bg-[var(--bg-1)]/95 px-3.5 py-1.5 num text-[11px] font-medium text-[var(--text-2)] shadow-sm"
              >
                {pill}
              </span>
            ))}
          </div>
        </section>

        <section id="onevisit" className="flex min-h-screen items-center py-20">
          <div className="pointer-events-auto surface-card w-full max-w-lg bg-[var(--bg-1)]/95 p-8 backdrop-blur-sm">
            <div className="num text-[11px] font-semibold uppercase tracking-wider text-[var(--info)]">
              01 · OneVisit Outpatient Flow
            </div>
            <h2 className="mt-2 text-2xl font-semibold tracking-tight text-[var(--text-1)]">
              Arrive when your doctor is actually ready.
            </h2>
            <p className="mt-2.5 text-sm leading-relaxed text-[var(--text-2)]">
              Instead of crowding waiting rooms for hours, SAATHI computes live
              doctor consultation pace and adjusts arrival windows automatically
              when delays or lab reports land.
            </p>

            <ul className="mt-5 space-y-3 border-t border-[var(--line)] pt-5 text-xs text-[var(--text-2)]">
              <li className="flex items-start gap-2.5">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brand)]" />
                <span>
                  <strong className="text-[var(--text-1)]">Smart Leave-Home Windows:</strong>{" "}
                  Combines live doctor EWMA pace with patient travel time so
                  families leave home at the right 15-minute window.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-[var(--info)]" />
                <span>
                  <strong className="text-[var(--text-1)]">Lab Boomerang Fast-Track:</strong>{" "}
                  Injects same-day review slots the moment diagnostic reports turn
                  ready, preventing needless next-day return trips.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ok)]" />
                <span>
                  <strong className="text-[var(--text-1)]">Waitlist Sniper Backfill:</strong>{" "}
                  Atomically matches sudden cancellations to nearby opted-in
                  waitlist patients using optimistic version locking.
                </span>
              </li>
            </ul>
          </div>
        </section>

        <section
          id="carebridge"
          className="flex min-h-screen items-center justify-end py-20"
        >
          <div className="pointer-events-auto surface-card w-full max-w-lg bg-[var(--bg-1)]/95 p-8 backdrop-blur-sm">
            <div className="num text-[11px] font-semibold uppercase tracking-wider text-[var(--warn)]">
              02 · CareBridge &amp; Local Ward Hardware
            </div>
            <h2 className="mt-2 text-2xl font-semibold tracking-tight text-[var(--text-1)]">
              Bedside requests that survive Wi-Fi &amp; cloud outages.
            </h2>
            <p className="mt-2.5 text-sm leading-relaxed text-[var(--text-2)]">
              Nonverbal patients press a tactile bedside button or dry-contact
              switch. Dual ESP32 boards confirm receipt at the nursing station and
              enforce strict clinical safety rules before routing.
            </p>

            <ul className="mt-5 space-y-3 border-t border-[var(--line)] pt-5 text-xs text-[var(--text-2)]">
              <li className="flex items-start gap-2.5">
                <Radio className="mt-0.5 h-4 w-4 shrink-0 text-[var(--warn)]" />
                <span>
                  <strong className="text-[var(--text-1)]">NPO / Fasting Guardrail:</strong>{" "}
                  If a fasting patient presses Water, SAATHI blocks attendant
                  delivery and escalates directly to{" "}
                  <span className="rounded-full border border-[var(--crit-border)] bg-[var(--crit-bg)] px-2 py-0.5 num font-semibold text-[var(--crit)]">
                    Nurse Only · Fasting
                  </span>
                  .
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <Radio className="mt-0.5 h-4 w-4 shrink-0 text-[var(--warn)]" />
                <span>
                  <strong className="text-[var(--text-1)]">3-Step Accountability:</strong>{" "}
                  Requests move strictly from Delivered -&gt; Acknowledged -&gt;
                  Resolved, with distinct Amber receipt vs. Green nurse ACK LEDs.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ok)]" />
                <span>
                  <strong className="text-[var(--text-1)]">Local NVS Replay:</strong>{" "}
                  The Ward Gateway buzzes and logs in flash memory even when USB or
                  Cloud AI is severed, flushing late packets cleanly on reconnect.
                </span>
              </li>
            </ul>
          </div>
        </section>

        <section
          id="voice"
          className="flex min-h-screen flex-col items-center justify-end pb-20 pt-24 text-center"
        >
          <div className="pointer-events-auto surface-card w-full max-w-2xl bg-[var(--bg-1)]/95 p-9 backdrop-blur-sm">
            <div className="num text-[11px] font-semibold uppercase tracking-wider text-[var(--brand)]">
              03 · Universal Access &amp; Safety Gate
            </div>
            <h2 className="mt-2 text-2xl font-semibold tracking-tight text-[var(--text-1)] sm:text-3xl">
              Speak naturally in English, Hindi, Kannada, or Telugu.
            </h2>
            <p className="mx-auto mt-3 max-w-xl text-sm leading-relaxed text-[var(--text-2)]">
              Handles new registrations without smartphone or Aadhaar lock-in,
              protects shared family phones via caregiver verification, and bypasses
              AI immediately to a human nurse on chest pain, breathlessness, or
              bleeding triggers.
            </p>

            <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
              <Link
                href="/console"
                className="inline-flex h-11 items-center gap-2 rounded-lg bg-[var(--brand)] px-6 text-sm font-semibold text-[var(--brand-ink)] transition hover:bg-[var(--brand-hover)]"
              >
                <span>Enter Live Command Center</span>
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                href="/console?voice=1"
                className="inline-flex h-11 items-center gap-2 rounded-lg border border-[var(--line-strong)] bg-[var(--bg-2)] px-5 text-sm font-medium text-[var(--text-1)] transition hover:bg-[var(--bg-3)]"
              >
                <Mic className="h-4 w-4 text-[var(--brand)]" />
                <span>Open Voice Receptionist</span>
              </Link>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
