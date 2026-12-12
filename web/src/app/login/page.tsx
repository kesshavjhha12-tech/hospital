"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  BedDouble,
  HeartPulse,
  Home,
  Moon,
  Plus,
  Shield,
  Stethoscope,
  Sun,
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { useTheme } from "@/lib/theme-context";
import type { UserRole } from "@/types/saathi";

const ROLE_CARDS: {
  accountId: string;
  role: UserRole;
  badge: string;
  desc: string;
  Icon: React.ComponentType<{ className?: string }>;
}[] = [
  {
    accountId: "OPS-01",
    role: "ADMIN",
    badge: "Full Command Access",
    desc: "All 3 views, Emergency Dispatch, Kill-AI circuit breaker, bed rebinding & full audit log.",
    Icon: Shield,
  },
  {
    accountId: "DOC-01",
    role: "DOCTOR",
    badge: "Cardiology OPD",
    desc: "OPD timeline, Call Next ripple, Emergency takeover, Lab Boomerang & Final Consultation Reports.",
    Icon: Stethoscope,
  },
  {
    accountId: "NUR-02",
    role: "NURSE",
    badge: "Ward 2 Bedside Care",
    desc: "CareBridge bedside queue (NURSE NPO pinned), 3D Ward Twin, 128x64 OLED mirror & 1-click triage.",
    Icon: HeartPulse,
  },
  {
    accountId: "UH-2088",
    role: "PATIENT",
    badge: "Outpatient · At Home (OPD)",
    desc: "Live Arrival Map, Leave-By countdown, On My Way / Running Late swap, Pre-Visit Checklist & Reports.",
    Icon: Home,
  },
  {
    accountId: "UH-2041",
    role: "PATIENT",
    badge: "Inpatient · Bed 102 Fasting",
    desc: "Bedside CareBridge help buttons (NPO Water routed to Nurse), 3-step tracker & rounds reports.",
    Icon: BedDouble,
  },
];

export default function LoginPage() {
  const router = useRouter();
  const { user, demoAccounts, loginWithCredentials, switchRole } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [identifier, setIdentifier] = useState("priya.nair@saathi.hospital");
  const [password, setPassword] = useState("saathi2026");
  const [error, setError] = useState<string | null>(null);
  const [loadingRole, setLoadingRole] = useState<string | null>(null);

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoadingRole("form");
    try {
      await loginWithCredentials(identifier, password);
      router.push("/console");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid credentials");
    } finally {
      setLoadingRole(null);
    }
  };

  const handleQuickRole = async (role: UserRole, accountId: string) => {
    setError(null);
    setLoadingRole(accountId);
    await switchRole(role, accountId);
    setLoadingRole(null);
    router.push("/console");
  };

  return (
    <div className="min-h-screen bg-[var(--bg-0)] text-[var(--text-1)]">
      {/* Minimal Top Bar */}
      <header className="flex h-[56px] items-center justify-between border-b border-[var(--line)] bg-[var(--bg-1)] px-6">
        <div className="flex items-center gap-3">
          <Link
            href="/"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--bg-2)] px-2.5 text-xs font-medium text-[var(--text-2)] transition hover:text-[var(--text-1)]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Overview</span>
          </Link>
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--brand-border)] bg-[var(--brand-soft)] text-[var(--brand)]">
              <Plus className="h-4 w-4 stroke-[2.5]" />
            </span>
            <span className="num text-xs font-bold tracking-wider">SAATHI</span>
          </div>
        </div>

        <button
          type="button"
          onClick={toggleTheme}
          className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--bg-2)] px-3 text-xs font-medium text-[var(--text-1)] transition hover:border-[var(--line-strong)]"
        >
          {theme === "light" ? <Sun className="h-3.5 w-3.5 text-[#D97706]" /> : <Moon className="h-3.5 w-3.5 text-[#5B9DF0]" />}
          <span>{theme === "light" ? "Light" : "Dark"}</span>
        </button>
      </header>

      <main className="mx-auto grid max-w-5xl grid-cols-1 gap-6 px-6 py-12 lg:grid-cols-[380px_1fr]">
        {/* Credential Sign-In Card */}
        <section className="surface-card p-6">
          <div className="num text-[11px] font-semibold uppercase tracking-wider text-[var(--brand)]">
            Hospital Staff &amp; Patient Portal
          </div>
          <h1 className="mt-1.5 text-xl font-semibold tracking-tight text-[var(--text-1)]">
            Sign in to SAATHI
          </h1>
          <p className="mt-1 text-xs leading-relaxed text-[var(--text-2)]">
            Sessions are tab-isolated so you can open Doctor, Nurse, and Patient tabs side by side for live multi-role sync.
          </p>

          <form onSubmit={handleFormSubmit} className="mt-5 space-y-3.5">
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-2)]">
                Staff ID / UHID / Email
              </label>
              <input
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="OPS-01, DOC-01, NUR-02, or UH-2041"
                className="h-9 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg-2)] px-3 text-xs text-[var(--text-1)] outline-none focus:border-[var(--brand)] focus:bg-[var(--bg-1)]"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-2)]">
                Password
              </label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="h-9 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg-2)] px-3 text-xs text-[var(--text-1)] outline-none focus:border-[var(--brand)] focus:bg-[var(--bg-1)]"
              />
            </div>

            {error && (
              <div className="rounded-lg border border-[var(--crit-border)] bg-[var(--crit-bg)] px-3 py-2 text-xs text-[var(--crit)]">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loadingRole !== null}
              className="flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-[var(--brand)] text-xs font-semibold text-[var(--brand-ink)] transition hover:bg-[var(--brand-hover)] disabled:opacity-50"
            >
              <span>{loadingRole === "form" ? "Signing in..." : "Sign In"}</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </form>

          <div className="mt-4 rounded-lg border border-[var(--line)] bg-[var(--bg-2)] p-3 text-[11px] text-[var(--text-2)]">
            Demo password for all IDs: <strong className="num text-[var(--text-1)]">saathi2026</strong>
          </div>
        </section>

        {/* 5 Instant Demo Role Cards */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-[var(--text-1)]">
                Instant Demo Roles (1-Click Sign-In)
              </h2>
              <p className="text-xs text-[var(--text-2)]">
                Active tab session:{" "}
                <strong className="text-[var(--brand)]">
                  {user.name} ({user.id} · {user.role})
                </strong>
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {ROLE_CARDS.map((card) => {
              const profile =
                demoAccounts.find((a) => a.id === card.accountId) ||
                demoAccounts[0];
              const isCurrent = user.id === profile.id;
              const Icon = card.Icon;
              return (
                <button
                  key={card.accountId}
                  type="button"
                  disabled={loadingRole !== null}
                  onClick={() => handleQuickRole(card.role, card.accountId)}
                  className={`surface-card flex flex-col justify-between p-4 text-left transition hover:border-[var(--brand)] ${
                    isCurrent ? "ring-2 ring-[var(--brand)]/25 border-[var(--brand)]" : ""
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--brand-border)] bg-[var(--brand-soft)] text-[var(--brand)]">
                        <Icon className="h-4 w-4" />
                      </span>
                      <span className="rounded-full border border-[var(--line)] bg-[var(--bg-2)] px-2.5 py-0.5 num text-[10px] font-semibold text-[var(--text-2)]">
                        {card.badge}
                      </span>
                    </div>

                    <div className="mt-3 text-sm font-semibold text-[var(--text-1)]">
                      {profile.name}
                    </div>
                    <div className="num text-[11px] text-[var(--text-3)]">
                      {profile.id} · {profile.role}
                      {profile.care_setting ? ` · ${profile.care_setting}` : ""}
                    </div>
                    <p className="mt-2 text-xs leading-relaxed text-[var(--text-2)]">
                      {card.desc}
                    </p>
                  </div>

                  <div className="mt-4 flex items-center justify-between border-t border-[var(--line)] pt-2.5 text-xs font-semibold text-[var(--brand)]">
                    <span>
                      {loadingRole === card.accountId
                        ? "Entering workspace..."
                        : `Enter as ${profile.name.split(" ")[0]}`}
                    </span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      </main>
    </div>
  );
}
