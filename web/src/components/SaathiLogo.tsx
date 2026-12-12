"use client";

import React from "react";

interface SaathiLogoProps {
  size?: "sm" | "md" | "lg" | "xl";
  showWordmark?: boolean;
  className?: string;
}

const SIZE_MAP = {
  sm: { box: 26, wordClass: "text-sm tracking-[0.12em]" },
  md: { box: 40, wordClass: "text-lg tracking-[0.12em]" },
  lg: { box: 54, wordClass: "text-2xl tracking-[0.12em]" },
  xl: { box: 64, wordClass: "text-3xl tracking-[0.12em]" },
} as const;

export default function SaathiLogo({
  size = "sm",
  showWordmark = true,
  className = "",
}: SaathiLogoProps) {
  const cfg = SIZE_MAP[size];

  return (
    <span className={`inline-flex shrink-0 items-center gap-2.5 ${className}`}>
      <svg
        width={cfg.box}
        height={cfg.box}
        viewBox="0 0 32 32"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-label="SAATHI Companion Emblem"
        className="shrink-0"
      >
        <rect
          x="0.75"
          y="0.75"
          width="30.5"
          height="30.5"
          rx="8.5"
          fill="#F5F8F4"
          stroke="#C7D3C6"
          strokeWidth="1.2"
        />
        {/* Bold rounded botanical sage capital S */}
        <path
          d="M19.2 9.4C18.0 7.9 16.0 7.1 13.5 7.1C9.8 7.1 7.3 9.2 7.3 12.2C7.3 15.4 10.2 16.7 13.8 17.5C17.1 18.3 19.0 19.3 19.0 21.4C19.0 23.5 17.0 24.8 14.0 24.8C11.4 24.8 9.2 23.8 7.9 22.0"
          stroke="#516B53"
          strokeWidth="4.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {/* Warm marigold amber companion orb nestled at top-right shoulder of S */}
        <circle cx="24.2" cy="8.4" r="5.3" fill="#E7A544" />
        {/* Tiny dark-charcoal friendly eyes */}
        <circle cx="22.6" cy="8.1" r="0.95" fill="#1F2720" />
        <circle cx="25.8" cy="8.1" r="0.95" fill="#1F2720" />
      </svg>

      {showWordmark && (
        <span
          className={`font-editorial font-bold text-[var(--text-1)] ${cfg.wordClass}`}
        >
          SAATHI
        </span>
      )}
    </span>
  );
}
