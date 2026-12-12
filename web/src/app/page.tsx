"use client";

import React, { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  BedDouble,
  Check,
  MapPin,
  Mic,
  Moon,
  Radio,
  ShieldCheck,
  Sun,
} from "lucide-react";
import SaathiLogo from "@/components/SaathiLogo";
import { buildApiUrl } from "@/lib/api";
import { useTheme } from "@/lib/theme-context";

const SaathiMascot3D = dynamic(() => import("@/components/SaathiMascot3D"), {
  ssr: false,
  loading: () => (
    <div className="flex h-full w-full items-center justify-center bg-transparent num text-xs text-[var(--text-3)]">
      Initializing SAATHI 3D Studio Stage...
    </div>
  ),
});

export default function LandingPage() {
  const { theme, toggleTheme } = useTheme();
  const isDark = theme === "dark";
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

  const glassCardClass = isDark
    ? "bg-[#161D17]/88 border-white/12 text-[#EDF2ED] shadow-[0_16px_38px_-12px_rgba(0,0,0,0.55)]"
    : "bg-white/90 border-[#D1DAD0] text-[#1F2720] shadow-[0_16px_38px_-12px_rgba(31,39,32,0.16)]";

  return (
    <div className="relative min-h-screen overflow-x-hidden bg-[var(--bg-0)] text-[var(--text-1)]">
      {/* Subtle ambient botanical sage + marigold washes */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0"
        style={{
          background: isDark
            ? "radial-gradient(circle at 18% 18%, rgba(115, 157, 118, 0.10), transparent 48%), radial-gradient(circle at 80% 58%, rgba(231, 165, 68, 0.08), transparent 46%)"
            : "radial-gradient(circle at 16% 15%, rgba(81, 107, 83, 0.08), transparent 48%), radial-gradient(circle at 78% 60%, rgba(231, 165, 68, 0.08), transparent 46%)",
        }}
      />

      {/* Sticky Translucent Navbar (68px) */}
      <header
        className={`sticky top-0 z-40 flex h-[68px] w-full items-center justify-between border-b px-6 backdrop-blur-md lg:px-10 ${
          isDark
            ? "border-white/10 bg-[#121713]/85"
            : "border-[#D2DBD1] bg-[#F7F9F6]/88"
        }`}
      >
        <div className="flex items-center gap-3.5">
          <Link href="/" className="flex items-center gap-3">
            <span
              className={`inline-flex items-center justify-center rounded-xl border p-1.5 ${
                isDark
                  ? "border-white/15 bg-[#1B231C] shadow-[0_4px_12px_-4px_rgba(0,0,0,0.4)]"
                  : "border-[#CFD8CE] bg-white shadow-[0_4px_12px_-4px_rgba(31,39,32,0.12)]"
              }`}
            >
              <SaathiLogo size="md" showWordmark={false} />
            </span>
            <div className="flex flex-col leading-none">
              <span
                className={`font-editorial text-lg font-bold tracking-wide ${
                  isDark ? "text-[#EDF2ED]" : "text-[#1D2B21]"
                }`}
              >
                SAATHI
              </span>
              <span className="mt-0.5 hidden text-[11px] font-medium text-[var(--text-3)] sm:inline">
                Hospital Coordination System
              </span>
            </div>
          </Link>

          <span className="hidden items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--bg-0)] px-2.5 py-1 num text-[11px] font-medium text-[var(--text-2)] sm:inline-flex">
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
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-gradient-to-b from-[#4F6B52] to-[#3B523D] px-4 text-xs font-semibold text-white shadow-sm transition hover:-translate-y-0.5"
          >
            <span>Open Command Center</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </header>

      {/* Editorial 2-Column Hero Stage */}
      <main className="relative z-10">
        <section className="mx-auto grid min-h-[calc(100vh-76px)] max-w-[1320px] grid-cols-1 items-center gap-8 px-6 pb-8 pt-8 lg:grid-cols-12 lg:px-12">
          {/* Left Column: Unobstructed Logo Lockup, Editorial Serif Headline & CTAs */}
          <div className="relative z-20 lg:col-span-6">
            {/* Hero Brand Emblem Lockup */}
            <div className="flex flex-wrap items-center gap-3.5">
              <div
                className={`inline-flex shrink-0 items-center justify-center rounded-2xl border p-2.5 ring-2 ring-[#E7A544]/20 ${
                  isDark
                    ? "border-white/15 bg-[#161D17]/95 shadow-[0_10px_24px_-8px_rgba(0,0,0,0.55)]"
                    : "border-[#CFD8CE] bg-white/95 shadow-[0_10px_24px_-8px_rgba(81,107,83,0.28)]"
                }`}
              >
                <SaathiLogo size="lg" showWordmark={false} />
              </div>

              <div className="flex flex-col items-start gap-1.5">
                <div
                  className={`inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 font-mono text-[11px] tracking-wide shadow-sm ${
                    isDark
                      ? "border-[#E7A544]/40 bg-[#232018]/90 text-[#EADCC0]"
                      : "border-[#E7A544]/45 bg-[#FAF6EC]/90 text-[#49534B]"
                  }`}
                >
                  <span className="text-[#E7A544]" aria-hidden="true">
                    ✦
                  </span>
                  <span>
                    CODERED 2026 — Clinical Logistics &amp; Bedside Telemetry
                  </span>
                </div>
                <span className="px-1 font-mono text-[11px] font-medium tracking-wide text-[var(--text-2)]">
                  SAATHI · Autonomous Hospital Coordination
                </span>
              </div>
            </div>

            {/* Editorial Serif Headline + Gold Underline */}
            <h1
              className={`font-editorial mt-5 text-4xl font-semibold leading-[1.06] tracking-[-0.02em] sm:text-5xl xl:text-[56px] ${
                isDark ? "text-[#EDF2ED]" : "text-[#1D2B21]"
              }`}
            >
              Calm, continuous coordination
              <br />
              for every{" "}
              <span className="relative inline-block">
                <span className="relative z-10">hospital visit.</span>
                <svg
                  aria-hidden="true"
                  viewBox="0 0 280 20"
                  fill="none"
                  className="pointer-events-none absolute -bottom-2 left-0 w-full"
                  preserveAspectRatio="none"
                >
                  <path
                    d="M3 11.5C68 4.5 196 3.5 276 9.5"
                    stroke="#E7A544"
                    strokeWidth="3.2"
                    strokeLinecap="round"
                  />
                  <path
                    d="M16 16.5C88 12.2 192 11.5 264 14.8"
                    stroke="#E7A544"
                    strokeWidth="1.9"
                    strokeLinecap="round"
                    opacity="0.72"
                  />
                </svg>
              </span>
            </h1>

            {/* Exact Subtitle Copy */}
            <p
              className={`mt-5 max-w-[490px] text-[15.5px] leading-[1.6] ${
                isDark ? "text-[#B8C4B9]" : "text-[#465248]"
              }`}
            >
              Multilingual voice intake, live outpatient arrival timing, and
              offline-resilient bedside assistance—built strictly for hospital
              coordination, never clinical diagnosis.
            </p>

            {/* 3 Tactile CTA Buttons */}
            <div className="mt-8 flex flex-wrap items-center gap-3.5">
              <Link
                href="/console"
                className="inline-flex items-center gap-2 rounded-xl border border-[#2F4331] bg-gradient-to-b from-[#4F6B52] to-[#3B523D] px-5 py-3 text-sm font-medium text-white shadow-[0_10px_24px_-8px_rgba(59,82,61,0.55),inset_0_1px_0_rgba(255,255,255,0.22)] transition-all hover:-translate-y-0.5"
              >
                <span>Launch Command Center</span>
                <ArrowRight className="h-4 w-4" />
              </Link>

              <Link
                href="/login"
                className={`inline-flex items-center rounded-xl border px-5 py-3 text-sm font-medium transition-all hover:-translate-y-0.5 ${
                  isDark
                    ? "border-white/15 bg-[#1B231C] text-[#EDF2ED] shadow-[0_6px_18px_-6px_rgba(0,0,0,0.45)] hover:bg-[#222C24]"
                    : "border-[#CFD8CE] bg-white/95 text-[#1F2720] shadow-[0_6px_18px_-6px_rgba(31,39,32,0.12)] hover:bg-white"
                }`}
              >
                Demo Role Sign-In
              </Link>

              <Link
                href="/console?voice=1"
                className={`inline-flex items-center gap-2 rounded-xl border px-5 py-3 text-sm font-medium ring-2 ring-[#E7A544]/15 transition-all hover:-translate-y-0.5 ${
                  isDark
                    ? "border-[#E7A544]/55 bg-[#1B231C]/95 text-[#EDF2ED] shadow-[0_8px_22px_-8px_rgba(231,165,68,0.28)]"
                    : "border-[#E7A544]/60 bg-white/95 text-[#1F2720] shadow-[0_8px_22px_-8px_rgba(231,165,68,0.35)]"
                }`}
              >
                <Mic className="h-4 w-4 text-[#E7A544]" />
                <span>Try Voice Receptionist</span>
              </Link>
            </div>

            {/* Bottom 4 Capability Pills */}
            <div className="mt-9 flex flex-wrap items-center gap-2.5">
              {[
                "EN · HI · KN · TE",
                "Offline ESP-NOW Hardware",
                "Zero Clinical Guesswork",
                "55-Scenario Verified",
              ].map((pill) => (
                <span
                  key={pill}
                  className={`rounded-full border px-4 py-1.5 font-mono text-[11px] backdrop-blur-sm ${
                    isDark
                      ? "border-white/10 bg-[#161D17]/85 text-[#D8E2D9] shadow-[0_4px_12px_-4px_rgba(0,0,0,0.35)]"
                      : "border-[#CFD8CE] bg-white/90 text-[#3E4A40] shadow-[0_4px_12px_-4px_rgba(31,39,32,0.08)]"
                  }`}
                >
                  {pill}
                </span>
              ))}
            </div>
          </div>

          {/* Right Column: Interactive 3D SAATHI Stage + 5 Orbiting Glass Telemetry Cards */}
          <div className="relative flex min-h-[480px] items-end justify-center lg:col-span-6 lg:min-h-[560px]">
            {/* Soft Studio Stage Aura behind robot */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-10 bottom-10 top-20 rounded-full blur-3xl"
              style={{
                background: isDark
                  ? "radial-gradient(circle, rgba(115,157,118,0.22) 0%, rgba(231,165,68,0.10) 50%, transparent 75%)"
                  : "radial-gradient(circle, rgba(81,107,83,0.16) 0%, rgba(231,165,68,0.12) 55%, transparent 78%)",
              }}
            />

            {/* Interactive 3D Robot Canvas positioned lower-center in right column */}
            <div className="pointer-events-auto relative z-10 h-[400px] w-full pt-10 sm:h-[440px] lg:h-[485px]">
              <SaathiMascot3D
                mode="scroll"
                scrollProgress={0}
                themeMode={theme}
              />
            </div>

            {/* 1. SAATHI Companion Speech Bubble (top-left) */}
            <div
              style={{ animationDelay: "0s" }}
              className={`animate-hero-float pointer-events-none absolute -left-6 top-[10%] z-20 hidden w-[262px] rounded-2xl border p-3.5 backdrop-blur-md md:block xl:-left-12 ${glassCardClass}`}
            >
              <div className="flex items-center gap-2">
                <SaathiLogo size="sm" showWordmark={false} />
                <span className="text-xs font-semibold">SAATHI Companion</span>
              </div>
              <p
                className={`mt-1.5 text-[11.5px] leading-snug ${
                  isDark ? "text-[#C6D1C7]" : "text-[#49554B]"
                }`}
              >
                &ldquo;Hello! How can I help you today? Would you like to book
                an appointment, check OPD wait times, or call a nurse?&rdquo;
              </p>
              <div className="mt-2.5 flex items-center justify-between gap-2">
                <svg
                  viewBox="0 0 116 20"
                  fill="none"
                  className="h-5 w-28"
                  aria-hidden="true"
                >
                  <path
                    d="M2 10C12 3 22 17 32 10C42 3 52 17 62 10C72 3 82 17 92 10C102 3 108 13 114 10"
                    stroke="#516B53"
                    strokeWidth="2"
                    strokeLinecap="round"
                  />
                  <path
                    d="M2 10C14 16 24 4 36 10C48 16 58 4 70 10C82 16 94 4 114 10"
                    stroke="#2A8C82"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    opacity="0.75"
                  />
                  <path
                    d="M4 11C18 6 30 15 44 10C58 5 74 14 88 9C100 5 106 12 113 10"
                    stroke="#E7A544"
                    strokeWidth="1.4"
                    strokeLinecap="round"
                    opacity="0.85"
                  />
                </svg>
                <span className="shrink-0 rounded-full bg-[#EAF3EC] px-2 py-0.5 text-[10px] font-medium text-[#355A3B]">
                  ● Ready to Listen
                </span>
              </div>
              {/* Speech bubble tail pointing down-right toward robot head */}
              <span
                aria-hidden="true"
                className={`absolute -bottom-2 right-7 h-4 w-4 rotate-45 border-b border-r ${
                  isDark
                    ? "border-white/12 bg-[#161D17]/90"
                    : "border-[#D1DAD0] bg-white/90"
                }`}
              />
            </div>

            {/* 2. Patient Journey Mini-Map Card (top-right) */}
            <div
              style={{ animationDelay: "0.7s" }}
              className={`animate-hero-float pointer-events-none absolute right-0 top-0 z-20 hidden w-[220px] rounded-2xl border p-3 backdrop-blur-md md:block ${glassCardClass}`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-[#EAF3EC] text-[#3C6643]">
                    <MapPin className="h-3.5 w-3.5" />
                  </span>
                  <div>
                    <div className="text-[11px] font-semibold">
                      Patient Journey
                    </div>
                    <div className="text-[10px] text-[var(--text-3)]">
                      Ananya Sharma (UH-2088)
                    </div>
                  </div>
                </div>
              </div>
              <div className="mt-1 text-[10.5px] font-semibold text-[#3C6643]">
                EN ROUTE · 14m ETA
              </div>

              <div
                className={`my-2 h-11 w-full overflow-hidden rounded-lg p-1 ${
                  isDark ? "bg-[#1E2720]" : "bg-[#F1F5F0]"
                }`}
              >
                <svg
                  viewBox="0 0 180 36"
                  fill="none"
                  className="h-full w-full"
                  aria-hidden="true"
                >
                  <path
                    d="M0 10H180M0 24H180M36 0V36M90 0V36M144 0V36"
                    stroke={isDark ? "#2F3D32" : "#DCE5DC"}
                    strokeWidth="0.9"
                  />
                  <polyline
                    points="12,28 52,25 84,14 128,16 164,8"
                    stroke="#2A8C82"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <circle cx="12" cy="28" r="3.2" fill="#516B53" />
                  <circle cx="164" cy="8" r="4" fill="#E7A544" />
                </svg>
              </div>

              <div className="flex items-center justify-between gap-1 text-[10px]">
                <span className="num text-[var(--text-2)]">
                  Leave-By: 09:22 AM
                </span>
                <span className="rounded-full bg-[#E9EFE8] px-2 py-0.5 font-medium text-[#3F5541]">
                  Cardiology
                </span>
              </div>
            </div>

            {/* 3. Emergency Dispatch Terracotta Card (middle-right) */}
            <div
              style={{ animationDelay: "1.4s" }}
              className="animate-hero-float pointer-events-none absolute -right-3 top-[38%] z-20 hidden w-[198px] rounded-2xl border border-white/25 bg-gradient-to-br from-[#CC614B]/92 to-[#A74238]/95 p-3.5 text-white shadow-[0_18px_38px_-10px_rgba(167,66,56,0.48)] backdrop-blur-md md:block"
            >
              <div className="flex items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-white/20">
                  <AlertTriangle className="h-3.5 w-3.5 text-white" />
                </span>
                <div>
                  <div className="text-[11px] font-semibold leading-tight">
                    Emergency Dispatch
                  </div>
                  <div className="text-[10px] text-white/80">
                    ER Bay 1 · Active Hold
                  </div>
                </div>
              </div>

              <svg
                viewBox="0 0 170 36"
                fill="none"
                className="my-1.5 h-9 w-full"
                aria-hidden="true"
              >
                <path
                  d="M2 20H34L44 13L53 26L64 5L74 31L84 18H110L118 11L127 23L136 18H168"
                  stroke="#FFE6DE"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>

              <div className="flex items-center justify-between text-[10px] font-medium text-white/95">
                <span>Trauma Team Alerted</span>
                <span className="rounded bg-white/15 px-1.5 py-0.5 font-mono text-[9px]">
                  Stable
                </span>
              </div>
              <div className="mt-0.5 text-[9.5px] text-white/75">
                Mini Telemetry: Stable
              </div>
            </div>

            {/* 4. Voice Desk Mini-Card (bottom-left) */}
            <div
              style={{ animationDelay: "2.1s" }}
              className={`animate-hero-float pointer-events-none absolute -left-4 bottom-[14%] z-20 hidden w-[172px] rounded-xl border p-2.5 backdrop-blur-md md:block ${glassCardClass}`}
            >
              <div className="flex items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-[#FAF6EC] text-[#E7A544]">
                  <Mic className="h-3.5 w-3.5" />
                </span>
                <span className="text-[11px] font-semibold">Voice Desk</span>
              </div>
              <div className="mt-1.5 font-mono text-[10px] font-semibold text-[#516B53]">
                EN · HI · KN · TE
              </div>
              <div className="mt-0.5 text-[10px] text-[var(--text-3)]">
                Hands-Free Audio Loop
              </div>
            </div>

            {/* 5. Ward 2 Bedside Alert Card (bottom-right) */}
            <div
              style={{ animationDelay: "2.8s" }}
              className={`animate-hero-float pointer-events-none absolute bottom-[6%] right-2 z-20 hidden w-[200px] rounded-xl border p-3 backdrop-blur-md md:block ${glassCardClass}`}
            >
              <div className="flex items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-[#EAF3EC] text-[#355A3B]">
                  <BedDouble className="h-3.5 w-3.5" />
                </span>
                <span className="text-[11px] font-semibold">Ward 2</span>
              </div>
              <div className="mt-1.5 text-[11px] font-semibold">
                Bed 102 — Water Request
              </div>
              <div className="mt-0.5 text-[10px] text-[var(--text-2)]">
                Nurse Acknowledged · Delivered (0.4m EWMA)
              </div>
            </div>
          </div>
        </section>

        {/* Supporting Editorial Product Chapters Below Hero */}
        <div className="mx-auto max-w-[1320px] space-y-12 px-6 pb-20 pt-8 lg:px-12">
          <section
            id="onevisit"
            className="surface-card grid grid-cols-1 gap-8 p-8 lg:grid-cols-12"
          >
            <div className="lg:col-span-5">
              <div className="num text-[11px] font-semibold uppercase tracking-wider text-[var(--info)]">
                01 · OneVisit Outpatient Flow
              </div>
              <h2 className="font-editorial mt-2 text-2xl font-semibold tracking-tight text-[var(--text-1)] sm:text-3xl">
                Arrive when your doctor is actually ready.
              </h2>
              <p className="mt-2.5 text-sm leading-relaxed text-[var(--text-2)]">
                Instead of crowding waiting rooms for hours, SAATHI computes
                live doctor consultation pace and adjusts arrival windows
                automatically when delays or lab reports land.
              </p>
            </div>
            <ul className="grid grid-cols-1 gap-4 text-xs text-[var(--text-2)] sm:grid-cols-3 lg:col-span-7">
              <li className="rounded-xl border border-[var(--line)] bg-[var(--bg-0)] p-4">
                <Check className="mb-2 h-4 w-4 text-[var(--brand)]" />
                <strong className="block text-[var(--text-1)]">
                  Smart Leave-Home Windows
                </strong>
                <span className="mt-1 block leading-relaxed">
                  Combines live doctor EWMA pace with patient travel time so
                  families leave home at the right 15-minute window.
                </span>
              </li>
              <li className="rounded-xl border border-[var(--line)] bg-[var(--bg-0)] p-4">
                <Check className="mb-2 h-4 w-4 text-[var(--info)]" />
                <strong className="block text-[var(--text-1)]">
                  Lab Boomerang Fast-Track
                </strong>
                <span className="mt-1 block leading-relaxed">
                  Injects same-day review slots the moment diagnostic reports
                  turn ready, preventing needless next-day return trips.
                </span>
              </li>
              <li className="rounded-xl border border-[var(--line)] bg-[var(--bg-0)] p-4">
                <Check className="mb-2 h-4 w-4 text-[var(--ok)]" />
                <strong className="block text-[var(--text-1)]">
                  Waitlist Sniper Backfill
                </strong>
                <span className="mt-1 block leading-relaxed">
                  Atomically matches sudden cancellations to nearby opted-in
                  waitlist patients using optimistic version locking.
                </span>
              </li>
            </ul>
          </section>

          <section
            id="carebridge"
            className="surface-card grid grid-cols-1 gap-8 p-8 lg:grid-cols-12"
          >
            <div className="lg:col-span-5">
              <div className="num text-[11px] font-semibold uppercase tracking-wider text-[var(--warn)]">
                02 · CareBridge &amp; Local Ward Hardware
              </div>
              <h2 className="font-editorial mt-2 text-2xl font-semibold tracking-tight text-[var(--text-1)] sm:text-3xl">
                Bedside requests that survive Wi-Fi &amp; cloud outages.
              </h2>
              <p className="mt-2.5 text-sm leading-relaxed text-[var(--text-2)]">
                Nonverbal patients press a tactile bedside button or dry-contact
                switch. Dual ESP32 boards confirm receipt at the nursing station
                and enforce strict clinical safety rules before routing.
              </p>
            </div>
            <ul className="grid grid-cols-1 gap-4 text-xs text-[var(--text-2)] sm:grid-cols-3 lg:col-span-7">
              <li className="rounded-xl border border-[var(--line)] bg-[var(--bg-0)] p-4">
                <Radio className="mb-2 h-4 w-4 text-[var(--warn)]" />
                <strong className="block text-[var(--text-1)]">
                  NPO / Fasting Guardrail
                </strong>
                <span className="mt-1 block leading-relaxed">
                  If a fasting patient presses Water, SAATHI blocks attendant
                  delivery and escalates directly to{" "}
                  <span className="rounded-full border border-[var(--crit-border)] bg-[var(--crit-bg)] px-2 py-0.5 num font-semibold text-[var(--crit)]">
                    Nurse Only
                  </span>
                  .
                </span>
              </li>
              <li className="rounded-xl border border-[var(--line)] bg-[var(--bg-0)] p-4">
                <Radio className="mb-2 h-4 w-4 text-[var(--warn)]" />
                <strong className="block text-[var(--text-1)]">
                  3-Step Accountability
                </strong>
                <span className="mt-1 block leading-relaxed">
                  Requests move strictly from Delivered -&gt; Acknowledged -&gt;
                  Resolved, with distinct Amber receipt vs. Green nurse ACK LEDs.
                </span>
              </li>
              <li className="rounded-xl border border-[var(--line)] bg-[var(--bg-0)] p-4">
                <ShieldCheck className="mb-2 h-4 w-4 text-[var(--ok)]" />
                <strong className="block text-[var(--text-1)]">
                  Local NVS Replay
                </strong>
                <span className="mt-1 block leading-relaxed">
                  The Ward Gateway buzzes and logs in flash memory even when USB
                  or Cloud AI is severed, flushing late packets cleanly on
                  reconnect.
                </span>
              </li>
            </ul>
          </section>

          <section
            id="voice"
            className="surface-card p-9 text-center"
          >
            <div className="num text-[11px] font-semibold uppercase tracking-wider text-[var(--brand)]">
              03 · Universal Access &amp; Safety Gate
            </div>
            <h2 className="font-editorial mt-2 text-2xl font-semibold tracking-tight text-[var(--text-1)] sm:text-3xl">
              Speak naturally in English, Hindi, Kannada, or Telugu.
            </h2>
            <p className="mx-auto mt-3 max-w-2xl text-sm leading-relaxed text-[var(--text-2)]">
              Handles new registrations without smartphone or Aadhaar lock-in,
              protects shared family phones via caregiver verification, and
              bypasses AI immediately to a human nurse on chest pain,
              breathlessness, or bleeding triggers.
            </p>

            <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
              <Link
                href="/console"
                className="inline-flex h-11 items-center gap-2 rounded-xl border border-[#2F4331] bg-gradient-to-b from-[#4F6B52] to-[#3B523D] px-6 text-sm font-semibold text-white transition hover:-translate-y-0.5"
              >
                <span>Enter Live Command Center</span>
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                href="/console?voice=1"
                className="inline-flex h-11 items-center gap-2 rounded-xl border border-[var(--line-strong)] bg-[var(--bg-2)] px-5 text-sm font-medium text-[var(--text-1)] transition hover:bg-[var(--bg-3)]"
              >
                <Mic className="h-4 w-4 text-[var(--brand)]" />
                <span>Open Voice Receptionist</span>
              </Link>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
