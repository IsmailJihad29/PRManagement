import type { Metadata } from "next";
import { Manrope } from "next/font/google";
import "./globals.css";

// Sky + lime re-theme (2026-12-29): Manrope for everything — UI text and
// ExtraBold headings, sans-only. Fraunces (serif) was dropped entirely;
// the font ships self-hosted via next/font/google.
const manrope = Manrope({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-manrope",
  display: "swap",
});

export const metadata: Metadata = {
  title: "PR Partner Relation Management",
  description: "Dashboard for requisitions, company connections, follow-ups and candidate referrals.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={manrope.variable}>
      <body>{children}</body>
    </html>
  );
}
