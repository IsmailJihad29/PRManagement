"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import type { CandidateDTO, PersonDTO, RequisitionDTO, TouchpointDTO } from "@/lib/types";

export default function RequisitionDetailPage() {
  const params = useParams();
  const id = String(params.id);
  const [data, setData] = useState<{ item: RequisitionDTO; people: PersonDTO[]; touchpoints: TouchpointDTO[]; candidates: CandidateDTO[] } | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    fetch(`/api/requisitions/${id}`)
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || "Not found");
        setData(j);
      })
      .catch((e) => setError(String(e)));
  }, [id]);

  if (error) return <main style={{ padding: 24 }}><p>{error}</p><Link href="/">← Back to dashboard</Link></main>;
  if (!data) return <main style={{ padding: 24 }}>Loading…</main>;
  const { item, people, touchpoints, candidates } = data;
  return (
    <main style={{ padding: 24, maxWidth: 900, margin: "0 auto" }}>
      <Link href="/">← Back to dashboard</Link>
      <h1>{item.company} — {item.role}</h1>
      <p>{item.source} · {item.status} · {item.headcount} opening(s) · {item.location || ""} · {item.budget || ""}</p>
      <p>{item.notes || ""}</p>
      <h2>Contacts ({people.length})</h2>
      {people.map((p) => <p key={p._id}><b>{p.name}</b> · {p.role || ""} · {p.connectionStatus} · {p.email || ""} {p.phone || ""}</p>)}
      <h2>Follow-ups ({touchpoints.length})</h2>
      {touchpoints.map((t) => <p key={t._id}>{t.type} · {new Date(t.date).toLocaleDateString()} — {t.notes || ""} (next: {t.nextFollowUpDate ? new Date(t.nextFollowUpDate).toLocaleDateString() : "—"})</p>)}
      <h2>Candidates ({candidates.length})</h2>
      {candidates.map((c) => <p key={c._id}><b>{c.name}</b> · {c.role || ""} · {c.status}</p>)}
    </main>
  );
}
