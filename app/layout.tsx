import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "PR Partner Relation Management",
  description: "Dashboard for requisitions, company connections, follow-ups and candidate referrals.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
