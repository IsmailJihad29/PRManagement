// Shared requisition detail view — used by the dashboard detail modal AND
// the standalone /requisitions/[id] page, so both look identical.
// Visual, organized layout: icon header + progress bar, contact card,
// icon tile grid, connected stepper, next-step card, timeline, candidates.
// Action callbacks are all optional — the standalone page passes none
// (read-only) while the modal passes the full set.

"use client";

import { useMemo } from "react";
import type { CandidateDTO, PersonDTO, RequisitionDTO, TouchpointDTO } from "@/lib/types";
import { Icon, initials, type IconName } from "./icons";

const STAGES = ["New", "Contacting", "Booked", "Shortlisting", "Referred", "Placed", "Closed"];

const FLOW_STEPS = [
  { n: 1, title: "Collect", hint: "Company, role and source are saved." },
  { n: 2, title: "Find contact", hint: "Add the contact person at this company." },
  { n: 3, title: "Connect", hint: "Reach out and log the first follow-up." },
  { n: 4, title: "Follow up", hint: "Keep following up until the company books it." },
  { n: 5, title: "Shortlist", hint: "Add candidates that match the required skills." },
  { n: 6, title: "Refer", hint: "Send a candidate as a referral, then mark it Placed." },
];

const NEXT_STEPS = [
  { label: "Requisition collected — now find who to contact.", cta: "Add contact person" },
  { label: "Find who to contact at this company.", cta: "Add contact person" },
  { label: "Establish the connection — log your first follow-up.", cta: "Log follow-up" },
  { label: "Follow up, then move it to Booked.", cta: "Log follow-up" },
  { label: "Shortlist a candidate for this role.", cta: "Shortlist candidate" },
  { label: "Send a candidate as a referral.", cta: "Send referral" },
];

function fmtDate(d?: string) {
  if (!d) return "—";
  return new Date(d).toLocaleDateString();
}
function daysAgo(d?: string) {
  if (!d) return 0;
  return Math.max(0, Math.floor((Date.now() - new Date(d).getTime()) / 86400000));
}
function waLink(v?: string) {
  if (!v) return "";
  return `https://wa.me/${v.replace(/\D/g, "")}`;
}
function normSkill(s: string) {
  return s.trim().toLowerCase();
}
function skillOverlap(a: string[], b: string[]) {
  const setB = new Set(b.map(normSkill));
  return a.filter((s) => setB.has(normSkill(s)));
}
function stagePillClass(s: string) {
  const m: Record<string, string> = { New: "stage-new", Contacting: "stage-contacting", Booked: "stage-booked", Shortlisting: "stage-shortlisting", Referred: "stage-referred", Placed: "stage-referred", Closed: "stage-closed" };
  return "pill status " + (m[s] || "");
}
function priorityClass(p: string) {
  // Detail header renders "Medium priority" etc. — a longer label set
  // than bare High/Medium/Low, so it gets its own fixed width.
  return "pill priority-long " + (p === "High" ? "high" : p === "Medium" ? "medium" : "low");
}
function priorityDot(p: string) {
  return p === "High" ? "#B45309" : p === "Medium" ? "#6D28D9" : "#6B7280";
}
function connPillClass(s: string) {
  return "pill conn " + s.toLowerCase().replace(/[^a-z]+/g, "-");
}
function candPillClass(s: string) {
  return "pill cand " + s.toLowerCase().replace(/[^a-z]+/g, "-");
}
function replyPillClass(s?: string) {
  if (s === "Replied") return "pill reply stage-referred";
  if (s === "Waiting for reply") return "pill reply stage-contacting";
  return "pill reply stage-closed";
}
function touchIcon(type: string): IconName {
  if (type === "Email") return "mail";
  if (type === "WhatsApp") return "whatsapp";
  if (type === "Phone Call") return "phone";
  if (type === "Meeting") return "video";
  return "chat";
}
function extLink(url: string) {
  return url.startsWith("http") ? url : `https://${url}`;
}

export type DetailViewProps = {
  item: RequisitionDTO;
  people: PersonDTO[];
  touchpoints: TouchpointDTO[];
  shortlisted: CandidateDTO[];
  allCandidates?: CandidateDTO[];
  personById?: Record<string, PersonDTO>;
  nextStage?: string | null;
  onClose?: () => void;
  onAddPerson?: () => void;
  addPersonHref?: string;
  onOpenPerson?: (p: PersonDTO) => void;
  onNextStep?: () => void;
  onMoveStage?: (stage: string) => void;
  onEditTouchpoint?: (t: TouchpointDTO) => void;
  onDeleteTouchpoint?: (id: string) => void;
  onLogConversation?: () => void;
  onShortlist?: (c: CandidateDTO) => void;
  onEditCandidate?: (c: CandidateDTO) => void;
  onAddCandidate?: () => void;
  onEditReq?: () => void;
  onDeleteReq?: () => void;
};

export default function RequisitionDetailView(props: DetailViewProps) {
  const { item, people, touchpoints, shortlisted } = props;
  const allCandidates = props.allCandidates || [];
  const personById = props.personById || {};

  // 6-step flow, computed from the same data the dashboard uses.
  const flow = useMemo(() => {
    const connected = people.some((p) => ["Connected", "Active Partner"].includes(p.connectionStatus));
    const booked = ["Booked", "Shortlisting", "Referred", "Closed"].includes(item.status);
    const referred = shortlisted.some((c) => ["Sent as Referral", "Placed"].includes(c.status)) || ["Referred", "Closed"].includes(item.status);
    const done = [true, people.length > 0, connected, booked, shortlisted.length > 0, referred];
    let current = done.findIndex((d) => !d);
    if (current === -1) current = 5;
    return { done, current, allDone: done.every(Boolean), next: NEXT_STEPS[current] };
  }, [item.status, people, shortlisted]);

  const matches = useMemo(() => {
    const need = (item.skills || []).map(normSkill);
    if (need.length === 0) return [];
    return allCandidates
      .map((c) => {
        const match = skillOverlap(c.skills || [], need);
        return { c, match, pct: need.length ? Math.round((match.length / need.length) * 100) : 0 };
      })
      .filter((x) => x.match.length > 0)
      .sort((a, b) => b.match.length - a.match.length || b.pct - a.pct);
  }, [item.skills, allCandidates]);

  const days = daysAgo(item.stageUpdatedAt || item.updatedAt);
  const progressPct = flow.allDone ? 100 : Math.round(((flow.current + 1) / 6) * 100);
  const stepLabel = flow.allDone ? "All steps done" : `Step ${flow.current + 1} of 6 — ${FLOW_STEPS[flow.current].title}`;

  return (
    <div>
      {/* ---------- 1. HEADER: avatar, title, pills, progress bar ---------- */}
      <div className="d-head">
        <div className="d-avatar">{initials(item.company)}</div>
        <div className="d-headmain">
          <h2>{item.company} — {item.role}</h2>
          <div className="d-headsub">{item.source} · Received {fmtDate(item.receivedDate)} · {days} day(s) in {item.status}</div>
          <div className="d-headpills">
            <span className={stagePillClass(item.status)}>{item.status}</span>
            <span className={priorityClass(item.priority)}>{item.priority} priority</span>
          </div>
        </div>
        {props.onClose && (
          <button className="d-close" onClick={props.onClose} aria-label="Close"><Icon name="x" size={16} /></button>
        )}
      </div>
      <div className="d-progress">
        <div className="d-progressbar"><i style={{ width: `${progressPct}%` }} /></div>
        <div className="d-progresslabel">{stepLabel}</div>
      </div>

      {/* ---------- 2. CONTACT PERSON — first, as a proper card ---------- */}
      <div className="d-sect">Contact person</div>
      {people.length === 0 ? (
        <div className="d-nocontact">
          <div className="d-nocontacticon"><Icon name="search" size={22} /></div>
          <div style={{ flex: 1, minWidth: 220 }}>
            <b>No contact person yet</b>
            <div className="meta" style={{ marginTop: 4 }}>Find who to contact at {item.company} — without a contact person you can&apos;t follow up or book this requisition.</div>
          </div>
          {props.onAddPerson ? (
            <button className="btn" onClick={props.onAddPerson}>+ Add contact person</button>
          ) : props.addPersonHref ? (
            <a className="btn" href={props.addPersonHref}>+ Add contact person</a>
          ) : null}
        </div>
      ) : (
        <>
          {people.map((p) => (
            <div key={p._id} className="d-person">
              <div className="d-personhead">
                <div className="d-avatar sm">{initials(p.name)}</div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div><b style={{ fontSize: 16 }}>{p.name}</b> <span className={connPillClass(p.connectionStatus)}>{p.connectionStatus}</span></div>
                  <div className="meta" style={{ marginTop: 4 }}>{p.role || "—"} · {p.company}</div>
                </div>
                {props.onOpenPerson && <button className="linkbtn" style={{ alignSelf: "center" }} onClick={() => props.onOpenPerson!(p)}>Full history →</button>}
              </div>
              <div className="d-channels">
                {p.phone && <a className="d-channel" href={`tel:${p.phone}`}><Icon name="phone" size={16} /><span>{p.phone}</span></a>}
                {p.whatsapp && <a className="d-channel" href={waLink(p.whatsapp)} target="_blank" rel="noreferrer"><Icon name="whatsapp" size={16} /><span>WhatsApp {p.whatsapp}</span></a>}
                {p.email && <a className="d-channel" href={`mailto:${p.email}`}><Icon name="mail" size={16} /><span>{p.email}</span></a>}
                {p.linkedin && <a className="d-channel" href={extLink(p.linkedin)} target="_blank" rel="noreferrer"><Icon name="linkedin" size={16} /><span>LinkedIn profile</span></a>}
                {!p.phone && !p.whatsapp && !p.email && !p.linkedin && <span className="meta">No contact details yet</span>}
              </div>
              {p.notes && <p className="pnotes" style={{ marginTop: 8 }}>{p.notes}</p>}
              <div className="meta" style={{ marginTop: 8 }}>Touch history: {touchpoints.filter((t) => t.personId === p._id).length} conversation(s) with this person</div>
              <div className="d-iconbtns">
                {p.phone && <a className="d-iconbtn" href={`tel:${p.phone}`}><Icon name="phone" size={15} />Call</a>}
                {p.whatsapp && <a className="d-iconbtn" href={waLink(p.whatsapp)} target="_blank" rel="noreferrer"><Icon name="whatsapp" size={15} />WhatsApp</a>}
                {p.email && <a className="d-iconbtn" href={`mailto:${p.email}`}><Icon name="mail" size={15} />Email</a>}
                {p.linkedin && <a className="d-iconbtn" href={extLink(p.linkedin)} target="_blank" rel="noreferrer"><Icon name="linkedin" size={15} />LinkedIn</a>}
              </div>
            </div>
          ))}
          <p className="attached-note">✓ Already attached — just contact them.</p>
        </>
      )}

      {/* ---------- 3. REQUISITION DETAILS — icon tile grid ---------- */}
      <div className="d-sect">Requisition details</div>
      <div className="d-tiles">
        <div className="d-tile"><div className="d-tileicon"><Icon name="building" /></div><div><span>Company</span><b>{item.company}</b></div></div>
        <div className="d-tile"><div className="d-tileicon"><Icon name="briefcase" /></div><div><span>Role</span><b>{item.role}</b></div></div>
        <div className="d-tile"><div className="d-tileicon"><Icon name="globe" /></div><div><span>Source</span><b>{item.source}</b></div></div>
        <div className="d-tile"><div className="d-tileicon"><Icon name="link" /></div><div><span>Source link</span>{item.sourceLink ? <a href={extLink(item.sourceLink)} target="_blank" rel="noreferrer">Open link →</a> : <b className="emptyval">—</b>}</div></div>
        <div className="d-tile"><div className="d-tileicon"><Icon name="pin" /></div><div><span>Location</span><b>{item.location || <span className="emptyval">—</span>}</b></div></div>
        <div className="d-tile"><div className="d-tileicon"><Icon name="users" /></div><div><span>Openings</span><b>{item.headcount ?? "—"}</b></div></div>
        <div className="d-tile"><div className="d-tileicon"><Icon name="flag" /></div><div><span>Priority</span><b><span className="d-pdot" style={{ background: priorityDot(item.priority) }} />{item.priority}</b></div></div>
        <div className="d-tile"><div className="d-tileicon"><Icon name="currency" /></div><div><span>Budget / Salary</span><b>{item.budget || <span className="emptyval">—</span>}</b></div></div>
        <div className="d-tile"><div className="d-tileicon"><Icon name="person" /></div><div><span>Assigned to</span><b>{item.assignedTo || <span className="emptyval">—</span>}</b></div></div>
        <div className="d-tile"><div className="d-tileicon"><Icon name="calendar" /></div><div><span>Deadline</span><b>{item.deadline ? fmtDate(item.deadline) : <span className="emptyval">—</span>}</b></div></div>
        <div className="d-tile"><div className="d-tileicon"><Icon name="calendar" /></div><div><span>Received date</span><b>{fmtDate(item.receivedDate)}</b></div></div>
        <div className="d-tile"><div className="d-tileicon"><Icon name="clock" /></div><div><span>Days in stage</span><b>{days} day(s) in {item.status}</b></div></div>
        <div className="d-tile wide"><div className="d-tileicon"><Icon name="tag" /></div><div><span>Skills</span>{(item.skills || []).length > 0 ? (item.skills || []).map((s) => <span className="tag" key={s}>{s}</span>) : <b className="emptyval">—</b>}</div></div>
        <div className="d-tile wide"><div className="d-tileicon"><Icon name="tag" /></div><div><span>Tags</span>{(item.tags || []).length > 0 ? (item.tags || []).map((t) => <span className="tag" key={t}>#{t}</span>) : <b className="emptyval">—</b>}</div></div>
        <div className="d-tile wide"><div className="d-tileicon"><Icon name="note" /></div><div><span>Notes</span><b>{item.notes || <span className="emptyval">—</span>}</b></div></div>
      </div>

      {/* ---------- 4. STEP FLOW — connected visual stepper + next card ---------- */}
      <div className="d-sect">Progress — step by step</div>
      <div className="d-stepper">
        {FLOW_STEPS.map((s, i) => (
          <div key={s.n} className={`d-step ${flow.done[i] ? "done" : i === flow.current ? "now" : ""}`}>
            <div className="d-stepcircle">{flow.done[i] ? <Icon name="check" size={15} /> : s.n}</div>
            <span className="d-steplabel">{s.title}</span>
          </div>
        ))}
      </div>
      <div className="d-nextcard">
        <div>
          <b>{flow.allDone ? "All steps done — referral sent." : `Next: ${flow.next.label}`}</b>
          {!flow.allDone && <div className="meta" style={{ marginTop: 4 }}>{FLOW_STEPS[flow.current].hint}</div>}
        </div>
        {!flow.allDone && props.onNextStep && <button className="btn small" onClick={props.onNextStep}>{flow.next.cta} →</button>}
      </div>

      {props.onMoveStage && (
        <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", marginTop: 16 }}>
          <label style={{ margin: 0 }}>Stage: </label>
          <select style={{ width: "auto" }} value={item.status} onChange={(e) => props.onMoveStage!(e.target.value)}>{STAGES.map((s) => <option key={s}>{s}</option>)}</select>
          <span className="meta">{days} day(s) in {item.status}</span>
          {props.nextStage && <button className="btn small move" onClick={() => props.onMoveStage!(props.nextStage!)}>Move to {props.nextStage} →</button>}
        </div>
      )}

      {/* ---------- 5. COMMUNICATION NOTES — vertical timeline ---------- */}
      <div className="d-sect">Communication timeline</div>
      {touchpoints.length === 0 && <p style={{ color: "var(--muted)" }}>No conversations logged yet. Log every call, WhatsApp and email here — who you spoke to, what they said, and what happens next.</p>}
      <div className="d-timeline">
        {touchpoints.map((t) => (
          <div key={t._id} className="d-tlnote">
            <div className="d-tldot"><Icon name={touchIcon(t.type)} size={15} /></div>
            <div className="d-tlcard">
              <div className="d-tlhead">
                <b>{t.type}</b><span className="meta"> · {fmtDate(t.date)}{t.personId && personById[t.personId] ? ` · with ${personById[t.personId].name}` : ""}</span>
                <span className={replyPillClass(t.replyStatus)}>{t.replyStatus || "Waiting for reply"}</span>
              </div>
              {t.notes && <p style={{ margin: "8px 0 0" }}>{t.notes}</p>}
              {t.outcome && <p className="d-tlout">They said / promised: {t.outcome}</p>}
              {t.nextStep && <p className="d-tlnext">Next step: {t.nextStep}</p>}
              <p className="meta" style={{ marginTop: 8 }}>Next follow-up: {fmtDate(t.nextFollowUpDate)}</p>
              {(props.onEditTouchpoint || props.onDeleteTouchpoint) && (
                <div style={{ marginTop: 8 }}>
                  {props.onEditTouchpoint && <button className="linkbtn" onClick={() => props.onEditTouchpoint!(t)}>Edit</button>}{" "}
                  {props.onDeleteTouchpoint && <button className="linkbtn" onClick={() => props.onDeleteTouchpoint!(t._id)}>Delete</button>}
                </div>
              )}
            </div>
          </div>
        ))}
      </div>
      {props.onLogConversation && <button className="btn small" onClick={props.onLogConversation}>+ Log a conversation</button>}

      {/* ---------- 6. CANDIDATES — match % bars ---------- */}
      <div className="d-sect">Matching candidates</div>
      <p className="meta">Candidates in your database whose skills match this role ({(item.skills || []).join(", ") || "no skills listed"}).</p>
      {matches.length === 0 && <p style={{ color: "var(--muted)" }}>No matching candidates yet. Add candidates with matching skills, or shortlist one below.</p>}
      {matches.map(({ c, match, pct }) => (
        <div key={c._id} className="d-candrow">
          <div className="d-avatar sm">{initials(c.name)}</div>
          <div className="d-candmain">
            <div><b>{c.name}</b> <span className="meta">· {c.role || ""}</span> <span className={candPillClass(c.status)}>{c.status}</span></div>
            <div className="d-matchbar"><i style={{ width: `${pct}%` }} /></div>
            <div className="meta">{pct}% match · {match.map((s) => <span className="tag" key={s}>{s}</span>)}</div>
          </div>
          {c.requisitionId === item._id
            ? <span className="meta" style={{ whiteSpace: "nowrap" }}>Shortlisted for this role</span>
            : props.onShortlist && <button className="linkbtn" onClick={() => props.onShortlist!(c)}>Shortlist →</button>}
        </div>
      ))}

      <div className="d-sect">Shortlisted candidates</div>
      {shortlisted.map((c) => (
        <div key={c._id} className="d-candrow">
          <div className="d-avatar sm">{initials(c.name)}</div>
          <div className="d-candmain">
            <div><b>{c.name}</b> <span className="meta">· {c.role || ""}</span> <span className={candPillClass(c.status)}>{c.status}</span></div>
            {(c.skills || []).length > 0 && <div style={{ marginTop: 8 }}>{(c.skills || []).map((s) => <span className="tag" key={s}>{s}</span>)}</div>}
          </div>
          {props.onEditCandidate && <button className="linkbtn" onClick={() => props.onEditCandidate!(c)}>Edit</button>}
        </div>
      ))}
      {shortlisted.length === 0 && <p style={{ color: "var(--muted)" }}>No candidates shortlisted for this requisition yet.</p>}
      {props.onAddCandidate && <button className="btn secondary small" style={{ marginTop: 8 }} onClick={props.onAddCandidate}>+ Shortlist candidate</button>}

      {(props.onEditReq || props.onDeleteReq || props.onClose) && (
        <div className="actions">
          {props.onDeleteReq && <button className="btn danger" onClick={props.onDeleteReq}>Delete requisition</button>}
          {props.onEditReq && <button className="btn secondary" onClick={props.onEditReq}>Edit</button>}
          {props.onClose && <button className="btn" onClick={props.onClose}>Close</button>}
        </div>
      )}
    </div>
  );
}
