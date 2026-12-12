import type { Metadata } from "next";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import localFont from "next/font/local";
import { AuthProvider } from "@/lib/auth-context";
import { ThemeProvider } from "@/lib/theme-context";
import "./globals.css";

const notoDevanagari = localFont({
  src: "../../node_modules/@fontsource/noto-sans-devanagari/files/noto-sans-devanagari-devanagari-400-normal.woff2",
  variable: "--font-noto-devanagari",
  display: "swap",
});

const notoKannada = localFont({
  src: "../../node_modules/@fontsource/noto-sans-kannada/files/noto-sans-kannada-kannada-400-normal.woff2",
  variable: "--font-noto-kannada",
  display: "swap",
});

const notoTelugu = localFont({
  src: "../../node_modules/@fontsource/noto-sans-telugu/files/noto-sans-telugu-telugu-400-normal.woff2",
  variable: "--font-noto-telugu",
  display: "swap",
});

export const metadata: Metadata = {
  title: "SAATHI Hospital Coordination System · Ward 2",
  description:
    "Clinical coordination console for OneVisit OPD, CareBridge Ward Telemetry, Universal Access Voice, and 3D Spatial Twin.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      data-theme="light"
      suppressHydrationWarning
      className={`${GeistSans.variable} ${GeistMono.variable} ${notoDevanagari.variable} ${notoKannada.variable} ${notoTelugu.variable}`}
    >
      <body className="min-h-screen bg-[var(--bg-0)] font-sans text-[var(--text-1)] antialiased">
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var t=localStorage.getItem('saathi_theme');if(t==='dark'||t==='light'){document.documentElement.dataset.theme=t;document.documentElement.style.colorScheme=t;}}catch(e){}})();`,
          }}
        />
        <ThemeProvider>
          <AuthProvider>{children}</AuthProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
