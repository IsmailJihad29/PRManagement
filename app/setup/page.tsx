"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { BrandLockup } from "../../components/Logo";

export const dynamic = "force-dynamic";

// One-time first-run setup: creates the FIRST Admin account. This page
// only works while zero users exist — the API returns 409 afterwards,
// and the page below shows "setup already complete" instead of the form.
export default function SetupPage() {
  const router = useRouter();
  const [status, setStatus] = useState<"checking" | "needed" | "done">("checking");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const r = await fetch("/api/auth/setup");
        const j = await r.json();
        if (!cancelled) setStatus(j.setupNeeded ? "needed" : "done");
      } catch {
        if (!cancelled) setStatus("done");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (password !== confirm) {
      setError("Passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      const r = await fetch("/api/auth/setup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, password }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || `Setup failed (${r.status})`);
      router.replace("/");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Setup failed. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="authwrap">
      <div className="authcard">
        <BrandLockup style={{ marginBottom: 16 }} />
        <h1>Set up your workspace</h1>
        <p className="sub">Create the first Admin account. There is no default password — you choose it here, and only an Admin can add more users later.</p>
        {status === "checking" && <p className="meta">Checking setup status…</p>}
        {status === "done" && (
          <p className="setup" style={{ marginTop: 16 }}>
            Setup is already complete. <a href="/login">Sign in instead</a>.
          </p>
        )}
        {status === "needed" && (
          <form onSubmit={submit}>
            <label className="fieldlabel" htmlFor="setup-name">Your name</label>
            <input id="setup-name" value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
            <label className="fieldlabel" htmlFor="setup-email">Email</label>
            <input id="setup-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
            <label className="fieldlabel" htmlFor="setup-password">Password (at least 8 characters)</label>
            <input id="setup-password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} />
            <label className="fieldlabel" htmlFor="setup-confirm">Confirm password</label>
            <input id="setup-confirm" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required minLength={8} />
            {error && (
              <p className="formerror" role="alert">{error}</p>
            )}
            <button className="btn" type="submit" disabled={busy} style={{ width: "100%", marginTop: 16 }}>
              {busy ? "Creating Admin account…" : "Create Admin account"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
