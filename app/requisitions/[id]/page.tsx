"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import type { CandidateDTO, PersonDTO, RequisitionDTO, TouchpointDTO } from "@/lib/types";

function waLink(v?: string) {
  if (!v) return "";
  return `https://wa.me/${v.replace(/\D/g, "")}`;
}
function fmtDate(d?: string) {
  if (!d) return "—";
  return new Date(d).toLocaleDateString();
}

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
      <h1 style={{ marginTop: 16 }}>{item.company} — {item.role}</h1>
      <p><span className={`pill stage-${item.status.toLowerCase()}`}>{item.status}</span></p>

      {/* Contact person — first, same as the dashboard detail view */}
      <div className="contactbox">
        <h3>Contact person</h3>
        {people.length === 0 ? (
          <div className="nocontact-alert">
            <div>
              <b>No contact person yet — find who to contact for this company.</b>
              <div className="meta">This requisition is at Step 2 of 6. Add the contact person from the dashboard, then you can follow up and book it.</div>
            </div>
            <Link className="btn" href="/">+ Add contact person</Link>
          </div>
        ) : (
          <>
            {people.map((p) => (
              <div key={p._id} className="contactcard">
                <div>
                  <b>{p.name}</b> · {p.role || "—"} · <span className="pill">{p.connectionStatus}</span>
                  <div className="meta">{p.email || "No email"}{p.phone ? ` · ${p.phone}` : ""}{p.whatsapp ? ` · WhatsApp ${p.whatsapp}` : ""}</div>
                  {p.linkedin && <div className="meta"><a href={p.linkedin.startsWith("http") ? p.linkedin : `https://${p.linkedin}`} target="_blank" rel="noreferrer">LinkedIn profile →</a></div>}
                </div>
                <div className="contactbtns">
                  {p.phone && <a className="cbtn" href={`tel:${p.phone}`}>Call</a>}
                  {p.whatsapp && <a className="cbtn" href={waLink(p.whatsapp)} target="_blank" rel="noreferrer">WhatsApp</a>}
                  {p.email && <a className="cbtn" href={`mailto:${p.email}`}>Email</a>}
                </div>
              </div>
            ))}
            <p className="attached-note">✓ Already attached — just contact them.</p>
          </>
        )}
      </div>

      {/* Everything that was entered for this requisition */}
      <h3 style={{ marginTop: 20 }}>Requisition details</h3>
      <div className="detailgrid">
        <div><span>Company</span><b>{item.company}</b></div>
        <div><span>Role</span><b>{item.role}</b></div>
        <div><span>Source</span><b>{item.source}</b></div>
        <div><span>Source link</span>{item.sourceLink ? <a href={item.sourceLink.startsWith("http") ? item.sourceLink : `https://${item.sourceLink}`} target="_blank" rel="noreferrer">Open link →</a> : <b>—</b>}</div>
        <div><span>Location</span><b>{item.location || "—"}</b></div>
        <div><span>Openings</span><b>{item.headcount}</b></div>
        <div><span>Priority</span><b>{item.priority}</b></div>
        <div><span>Budget / Salary</span><b>{item.budget || "—"}</b></div>
        <div><span>Skills</span>{(item.skills || []).length > 0 ? (item.skills || []).map((s) => <span className="tag" key={s}>{s}</span>) : <b>—</b>}</div>
        <div><span>Tags</span>{(item.tags || []).length > 0 ? (item.tags || []).map((t) => <span className="tag" key={t}>#{t}</span>) : <b>—</b>}</div>
        <div><span>Assigned to</span><b>{item.assignedTo || "—"}</b></div>
        <div><span>Deadline</span><b>{item.deadline ? fmtDate(item.deadline) : "—"}</b></div>
        <div><span>Received date</span><b>{fmtDate(item.receivedDate)}</b></div>
        <div><span>Current stage</span><span className={`pill stage-${item.status.toLowerCase()}`}>{item.status}</span></div>
        <div><span>Notes</span><b>{item.notes || "—"}</b></div>
      </div>

      <h2 style={{ marginTop: 24 }}>Follow-ups ({touchpoints.length})</h2>
      {touchpoints.length === 0 && <p className="meta">No conversations logged yet.</p>}
      <ul className="timeline">
        {touchpoints.map((t) => (
          <li key={t._id}>
            <b>{t.type}</b> · {fmtDate(t.date)} · {t.replyStatus || "Waiting for reply"}
            {t.notes && <div>{t.notes}</div>}
            {t.outcome && <div style={{ fontSize: 13 }}>They said / promised: {t.outcome}</div>}
            {t.nextStep && <div style={{ fontSize: 13, fontWeight: 600 }}>Next step: {t.nextStep}</div>}
          </li>
        ))}
      </ul>

      <h2 style={{ marginTop: 24 }}>Candidates ({candidates.length})</h2>
      {candidates.length === 0 && <p className="meta">No candidates shortlisted for this requisition yet.</p>}
      {candidates.map((c) => <p key={c._id}><b>{c.name}</b> · {c.role || ""} · <span className="pill">{c.status}</span></p>)}
    </main>
  );
}
