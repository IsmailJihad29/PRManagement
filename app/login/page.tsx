"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { BrandLockup } from "../../components/Logo";

export const dynamic = "force-dynamic";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [setupNeeded, setSetupNeeded] = useState<boolean | null>(null);

  // Already signed in? Go straight to the dashboard.
  // No users at all? This is first run — send them to /setup.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const me = await fetch("/api/auth/me");
        if (!cancelled && me.ok) router.replace("/");
      } catch {
        /* offline — the form still works */
      }
      try {
        const s = await fetch("/api/auth/setup");
        const j = await s.json();
        if (!cancelled && j.setupNeeded) setSetupNeeded(true);
      } catch {
        /* setup check is best-effort */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [router]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const r = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || `Sign-in failed (${r.status})`);
      router.replace("/");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign-in failed. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="authwrap">
      <div className="authcard">
        <BrandLockup style={{ marginBottom: 16 }} />
        <h1>Sign in</h1>
        <p className="sub">Sign in to your PR Management workspace.</p>
        {setupNeeded && (
          <p className="setup" style={{ marginTop: 16 }}>
            No account exists yet. <a href="/setup">Create the first Admin account</a>.
          </p>
        )}
        <form onSubmit={submit}>
          <label className="fieldlabel" htmlFor="login-email">Email</label>
          <input
            id="login-email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            autoFocus
          />
          <label className="fieldlabel" htmlFor="login-password">Password</label>
          <input
            id="login-password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
          {error && (
            <p className="formerror" role="alert">{error}</p>
          )}
          <button className="btn" type="submit" disabled={busy} style={{ width: "100%", marginTop: 16 }}>
            {busy ? "Signing in…" : "Sign in"}
          </button>
        </form>
      </div>
    </div>
  );
}
