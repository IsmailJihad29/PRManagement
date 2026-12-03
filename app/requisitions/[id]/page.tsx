"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import type { CandidateDTO, PersonDTO, RequisitionDTO, TouchpointDTO } from "@/lib/types";
import RequisitionDetailView from "@/components/RequisitionDetailView";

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

  if (error) return <main className="page"><p>{error}</p><Link href="/">← Back to dashboard</Link></main>;
  if (!data) return <main className="page"><div className="loadingbox">Loading your requisition…</div></main>;
  const { item, people, touchpoints, candidates } = data;
  return (
    <main className="page">
      <Link href="/">← Back to dashboard</Link>
      <div className="card" style={{ marginTop: 16 }}>
        {/* Same visual layout as the dashboard detail modal; read-only here —
            actions (edit, move stage, log notes) live on the dashboard. */}
        <RequisitionDetailView
          item={item}
          people={people}
          touchpoints={touchpoints}
          shortlisted={candidates}
          allCandidates={candidates}
          addPersonHref="/"
        />
      </div>
    </main>
  );
}
