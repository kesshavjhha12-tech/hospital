import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "SAATHI — Hospital Coordination System | CODERED 2026",
  description:
    "India-first, voice-enabled Hospital Coordination Command Center with OneVisit OPD Engine, CareBridge Ward Telemetry, and 3D Spatial Twin.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-[#06090F] font-sans text-slate-100 antialiased surgical-grid-bg">
        {children}
      </body>
    </html>
  );
}
