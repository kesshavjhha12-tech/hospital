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
  IndianRupee,
  Moon,
  Package,
  Shield,
  Stethoscope,
  Sun,
} from "lucide-react";
import SaathiLogo from "@/components/SaathiLogo";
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
  {
    accountId: "FIN-01",
    role: "FINANCE",
    badge: "Finance & Payroll",
    desc: "Hospital payroll execution, itemized patient billing, UPI/Card settlement & net ledger monitor.",
    Icon: IndianRupee,
  },
  {
    accountId: "STK-01",
    role: "STOCK",
    badge: "Pharmacy & Ward Stores",
    desc: "In-house medical supplies SKU tracker, low-stock threshold alerts & restock/dispatch ledger.",
    Icon: Package,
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
    <div className="saathi-canvas-bg min-h-screen text-[var(--text-1)]">
      {/* Glassmorphic Header */}
      <header className="saathi-glass-header sticky top-0 z-30 flex h-[62px] items-center justify-between px-6">
        <div className="flex items-center gap-3">
          <Link
            href="/"
            className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--bg-1)] px-3 text-xs font-medium text-[var(--text-2)] transition hover:text-[var(--text-1)]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Overview</span>
          </Link>
          <SaathiLogo size="sm" showWordmark />
        </div>

        <button
          type="button"
          onClick={toggleTheme}
          className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--bg-1)] px-3 text-xs font-medium text-[var(--text-1)] transition hover:border-[var(--line-strong)]"
        >
          {theme === "light" ? <Sun className="h-3.5 w-3.5 text-[#D97706]" /> : <Moon className="h-3.5 w-3.5 text-[#5B9DF0]" />}
          <span>{theme === "light" ? "Light" : "Dark"}</span>
        </button>
      </header>

      <main className="mx-auto max-w-6xl space-y-8 px-6 py-10">
        {/* Editorial Header with Prominent Logo */}
        <section className="flex flex-wrap items-center justify-between gap-5">
          <div className="flex items-center gap-4">
            <div className="saathi-bento flex items-center justify-center p-2.5 ring-2 ring-[#E7A544]/20">
              <SaathiLogo size="xl" showWordmark={false} />
            </div>
            <div>
              <div className="num text-[11px] font-semibold uppercase tracking-wider text-[var(--brand)]">
                Hospital Staff &amp; Patient Portal · 7 Role Hierarchies
              </div>
              <h1 className="font-editorial mt-1 text-3xl font-semibold tracking-tight text-[var(--text-1)] sm:text-4xl">
                Choose your hospital workspace
              </h1>
              <p className="mt-1 text-xs text-[var(--text-2)]">
                Active tab session:{" "}
                <strong className="text-[var(--brand)]">
                  {user.name} ({user.id} · {user.role})
                </strong>{" "}
                — sessions are tab-isolated for live side-by-side sync.
              </p>
            </div>
          </div>
        </section>

        {/* 7-Card Bento Hierarchy Grid */}
        <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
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
                className={`saathi-bento saathi-bento-hover flex flex-col justify-between p-5 text-left ${
                  isCurrent ? "border-[var(--brand)] ring-2 ring-[var(--brand)]/25" : ""
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex h-10 w-10 items-center justify-center rounded-2xl border border-[var(--brand-border)] bg-[var(--brand-soft)] text-[var(--brand)]">
                      <Icon className="h-5 w-5" />
                    </span>
                    <span className="rounded-full border border-[var(--line)] bg-[var(--bg-2)] px-2.5 py-0.5 num text-[10px] font-semibold text-[var(--text-2)]">
                      {card.badge}
                    </span>
                  </div>

                  <div className="font-editorial mt-4 text-lg font-semibold text-[var(--text-1)]">
                    {profile.name}
                  </div>
                  <div className="num text-[11px] font-medium text-[var(--text-3)]">
                    {profile.id} · {profile.role}
                    {profile.care_setting ? ` · ${profile.care_setting}` : ""}
                  </div>
                  <p className="mt-2.5 text-xs leading-relaxed text-[var(--text-2)]">
                    {card.desc}
                  </p>
                </div>

                <div className="mt-4 flex items-center justify-between border-t border-[var(--line)] pt-3 text-xs font-semibold text-[var(--brand)]">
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
        </section>

        {/* Manual Sign-In Tucked Cleanly Below */}
        <section className="saathi-bento p-6">
          <div className="grid grid-cols-1 items-end gap-5 lg:grid-cols-12">
            <div className="lg:col-span-4">
              <div className="num text-[11px] font-semibold uppercase tracking-wider text-[var(--text-3)]">
                Credential Sign-In
              </div>
              <h2 className="font-editorial mt-1 text-lg font-semibold text-[var(--text-1)]">
                Sign in with Staff ID or UHID
              </h2>
              <p className="mt-1 text-xs text-[var(--text-2)]">
                Demo password for all IDs:{" "}
                <strong className="num text-[var(--text-1)]">saathi2026</strong>
              </p>
            </div>

            <form
              onSubmit={handleFormSubmit}
              className="grid grid-cols-1 items-end gap-3 sm:grid-cols-3 lg:col-span-8"
            >
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--text-2)]">
                  Staff ID / UHID / Email
                </label>
                <input
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="OPS-01, DOC-01, NUR-02, UH-2088..."
                  className="h-10 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--bg-2)] px-3 text-xs text-[var(--text-1)] outline-none focus:border-[var(--brand)] focus:bg-[var(--bg-1)]"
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
                  className="h-10 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--bg-2)] px-3 text-xs text-[var(--text-1)] outline-none focus:border-[var(--brand)] focus:bg-[var(--bg-1)]"
                />
              </div>

              <button
                type="submit"
                disabled={loadingRole !== null}
                className="saathi-btn-primary flex h-10 w-full items-center justify-center gap-2 rounded-xl text-xs font-semibold disabled:opacity-50"
              >
                <span>{loadingRole === "form" ? "Signing in..." : "Sign In"}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>

              {error && (
                <div className="sm:col-span-3 rounded-xl border border-[var(--crit-border)] bg-[var(--crit-bg)] px-3 py-2 text-xs text-[var(--crit)]">
                  {error}
                </div>
              )}
            </form>
          </div>
        </section>
      </main>
    </div>
  );
}
