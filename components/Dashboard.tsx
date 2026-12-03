"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { CandidateDTO, PersonDTO, RequisitionDTO, StatsDTO, TouchpointDTO } from "@/lib/types";

const STAGES = ["New", "Contacting", "Booked", "Shortlisting", "Referred", "Closed"];
const SOURCES = ["Facebook", "WhatsApp", "Instagram", "LinkedIn", "Other"];
const CONN_STATUSES = ["To Find", "To Contact", "Connecting", "Connected", "Active Partner", "Dormant"];
const CAND_STATUSES = ["Shortlisted", "Sent as Referral", "Placed", "Rejected"];

// v3 flow, shown as 5 numbered steps at the top of the page.
const FLOW = [
  { n: 1, title: "Collect requisition", text: "From Facebook, WhatsApp, Instagram & LinkedIn", target: "pipeline" },
  { n: 2, title: "Find who to contact", text: "Who is the right person at that company?", target: "people" },
  { n: 3, title: "Establish connection", text: "Reach out and build the relationship", target: "people" },
  { n: 4, title: "Follow up & book", text: "Email, WhatsApp & calls until it is booked", target: "followups" },
  { n: 5, title: "Shortlist & refer", text: "Send the best candidates as referrals", target: "candidates" },
];

function fmtDate(d?: string) {
  if (!d) return "—";
  return new Date(d).toLocaleDateString();
}
function waLink(v?: string) {
  if (!v) return "";
  const digits = v.replace(/\D/g, "");
  return `https://wa.me/${digits}`;
}
function asList(v: string) {
  return v.split(",").map((s) => s.trim()).filter(Boolean);
}
function statusClass(s: string) {
  return "pill " + s.toLowerCase().replace(/[^a-z]+/g, "-");
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { ...init, headers: { "Content-Type": "application/json", ...(init?.headers || {}) } });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || `Request failed (${r.status})`);
  return j as T;
}

export default function Dashboard() {
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [setupMsg, setSetupMsg] = useState("");
  const [error, setError] = useState("");
  const [stats, setStats] = useState<StatsDTO | null>(null);
  const [reqs, setReqs] = useState<RequisitionDTO[]>([]);
  const [people, setPeople] = useState<PersonDTO[]>([]);
  const [candidates, setCandidates] = useState<CandidateDTO[]>([]);
  const [due, setDue] = useState<TouchpointDTO[]>([]);
  const [reqSearch, setReqSearch] = useState("");
  const [peopleSearch, setPeopleSearch] = useState("");
  const [candSearch, setCandSearch] = useState("");
  const [source, setSource] = useState("");
  const [personStatus, setPersonStatus] = useState("");
  const [personCompany, setPersonCompany] = useState("");
  const [showToEstablish, setShowToEstablish] = useState(false);
  const [candStatus, setCandStatus] = useState("");

  const [reqForm, setReqForm] = useState<Partial<RequisitionDTO> & { skillsText?: string } | null>(null);
  const [personForm, setPersonForm] = useState<Partial<PersonDTO> | null>(null);
  const [candForm, setCandForm] = useState<Partial<CandidateDTO> & { skillsText?: string } | null>(null);
  const [detail, setDetail] = useState<RequisitionDTO | null>(null);
  const [detailPeople, setDetailPeople] = useState<PersonDTO[]>([]);
  const [detailTouch, setDetailTouch] = useState<TouchpointDTO[]>([]);
  const [detailCands, setDetailCands] = useState<CandidateDTO[]>([]);
  const [tpForm, setTpForm] = useState<{ type: string; date: string; notes: string; nextFollowUpDate: string; personId: string } | null>(null);

  const load = useCallback(async () => {
    setError("");
    try {
      const [s, r, p, c, d] = await Promise.all([
        api<{ configured?: boolean; stats?: StatsDTO; error?: string }>("/api/stats"),
        api<{ configured?: boolean; items: RequisitionDTO[]; error?: string }>("/api/requisitions"),
        api<{ configured?: boolean; items: PersonDTO[]; error?: string }>("/api/people"),
        api<{ configured?: boolean; items: CandidateDTO[]; error?: string }>("/api/candidates"),
        api<{ configured?: boolean; items: TouchpointDTO[]; error?: string }>("/api/touchpoints?due=true"),
      ]);
      if (s.configured === false || r.configured === false) {
        setConfigured(false);
        setSetupMsg(s.error || r.error || "Database not configured.");
        return;
      }
      setConfigured(true);
      if (s.stats) setStats(s.stats);
      setReqs(r.items || []);
      setPeople(p.items || []);
      setCandidates(c.items || []);
      setDue(d.items || []);
    } catch (e) {
      setError(String(e));
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const openDetail = useCallback(async (req: RequisitionDTO) => {
    setDetail(req);
    try {
      const j = await api<{ people: PersonDTO[]; touchpoints: TouchpointDTO[]; candidates: CandidateDTO[] }>(`/api/requisitions/${req._id}`);
      setDetailPeople(j.people || []);
      setDetailTouch(j.touchpoints || []);
      setDetailCands(j.candidates || []);
    } catch { /* detail still shows the requisition itself */ }
  }, []);

  const filteredReqs = useMemo(() => reqs.filter((r) => {
    if (source && r.source !== source) return false;
    if (reqSearch && !`${r.company} ${r.role} ${r.location || ""}`.toLowerCase().includes(reqSearch.toLowerCase())) return false;
    return true;
  }), [reqs, source, reqSearch]);

  const filteredPeople = useMemo(() => people.filter((p) => {
    if (personStatus && p.connectionStatus !== personStatus) return false;
    if (personCompany && p.company !== personCompany) return false;
    if (showToEstablish && !["To Find", "To Contact", "Connecting"].includes(p.connectionStatus)) return false;
    if (peopleSearch && !`${p.name} ${p.company} ${p.role || ""} ${p.email || ""}`.toLowerCase().includes(peopleSearch.toLowerCase())) return false;
    return true;
  }), [people, personStatus, personCompany, showToEstablish, peopleSearch]);

  const filteredCands = useMemo(() => candidates.filter((c) => {
    if (candStatus && c.status !== candStatus) return false;
    if (candSearch && !`${c.name} ${c.role || ""} ${c.email || ""}`.toLowerCase().includes(candSearch.toLowerCase())) return false;
    return true;
  }), [candidates, candStatus, candSearch]);

  const companies = useMemo(() => [...new Set(people.map((p) => p.company))].sort(), [people]);
  const reqById = useMemo(() => Object.fromEntries(reqs.map((r) => [r._id, r])), [reqs]);
  const toEstablish = useMemo(() => people.filter((p) => ["To Find", "To Contact", "Connecting"].includes(p.connectionStatus)), [people]);
  const statusCounts = useMemo(() => {
    const m: Record<string, number> = {};
    for (const p of people) m[p.connectionStatus] = (m[p.connectionStatus] || 0) + 1;
    return m;
  }, [people]);

  async function saveReq(e: React.FormEvent) {
    e.preventDefault();
    if (!reqForm) return;
    const payload = { ...reqForm, skills: asList(reqForm.skillsText || (reqForm.skills || []).join(", ")) };
    delete (payload as Record<string, unknown>).skillsText;
    if (reqForm._id) await api(`/api/requisitions/${reqForm._id}`, { method: "PUT", body: JSON.stringify(payload) });
    else await api("/api/requisitions", { method: "POST", body: JSON.stringify(payload) });
    setReqForm(null); load();
  }
  async function savePerson(e: React.FormEvent) {
    e.preventDefault();
    if (!personForm) return;
    if (personForm._id) await api(`/api/people/${personForm._id}`, { method: "PUT", body: JSON.stringify(personForm) });
    else await api("/api/people", { method: "POST", body: JSON.stringify(personForm) });
    setPersonForm(null); load();
  }
  async function saveCand(e: React.FormEvent) {
    e.preventDefault();
    if (!candForm) return;
    const payload = { ...candForm, skills: asList(candForm.skillsText || (candForm.skills || []).join(", ")) };
    delete (payload as Record<string, unknown>).skillsText;
    if (candForm._id) await api(`/api/candidates/${candForm._id}`, { method: "PUT", body: JSON.stringify(payload) });
    else await api("/api/candidates", { method: "POST", body: JSON.stringify(payload) });
    setCandForm(null); load(); if (detail) openDetail(detail);
  }
  async function saveTouchpoint(e: React.FormEvent) {
    e.preventDefault();
    if (!detail || !tpForm) return;
    await api("/api/touchpoints", { method: "POST", body: JSON.stringify({ ...tpForm, requisitionId: detail._id, personId: tpForm.personId || undefined, nextFollowUpDate: tpForm.nextFollowUpDate || undefined }) });
    setTpForm(null); load(); openDetail(detail);
  }
  async function moveStage(req: RequisitionDTO, status: string) {
    await api(`/api/requisitions/${req._id}`, { method: "PUT", body: JSON.stringify({ status }) });
    load(); if (detail?._id === req._id) openDetail({ ...req, status });
  }
  async function remove(kind: "requisitions" | "people" | "candidates", id: string) {
    if (!confirm("Delete this record? This cannot be undone.")) return;
    await api(`/api/${kind}/${id}`, { method: "DELETE" });
    load(); if (kind === "requisitions") setDetail(null);
  }
  function scrollTo(id: string) {
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth" });
  }

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">PR Partner<small>Relation Management</small></div>
        <nav className="nav">
          <button onClick={() => scrollTo("people")}>People &amp; Connections</button>
          <button onClick={() => scrollTo("pipeline")}>Pipeline</button>
          <button onClick={() => scrollTo("candidates")}>Candidates</button>
          <div className="hint">How it works</div>
          <div style={{ fontSize: 12, color: "#94a3b8", padding: "0 12px", lineHeight: 1.9 }}>
            1 · Collect requisition<br />2 · Find who to contact<br />3 · Establish connection<br />4 · Follow up &amp; book<br />5 · Shortlist &amp; refer
          </div>
          <div className="hint">Quick add</div>
          <button className="btn" onClick={() => setPersonForm({ connectionStatus: "To Find" })}>+ Add person</button>
          <button className="btn secondary" style={{ marginTop: 8 }} onClick={() => setReqForm({ source: "Facebook", status: "New", priority: "Medium", headcount: 1, receivedDate: new Date().toISOString().slice(0, 10) })}>+ New requisition</button>
        </nav>
      </aside>

      <main className="main">
        {/* ---- v3 header: title + 5-step flow ---- */}
        <div className="topbar">
          <div>
            <h1>PR Partner Relation Management</h1>
            <p>Requisitions from Facebook, WhatsApp, Instagram and LinkedIn — and the people you need to connect with at each company.</p>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="btn secondary" onClick={() => setPersonForm({ connectionStatus: "To Find" })}>+ Add person</button>
            <button className="btn" onClick={() => setReqForm({ source: "Facebook", status: "New", priority: "Medium", headcount: 1, receivedDate: new Date().toISOString().slice(0, 10) })}>+ New requisition</button>
          </div>
        </div>

        <div className="flow">
          {FLOW.map((s) => (
            <button key={s.n} className="step" onClick={() => scrollTo(s.target)}>
              <span className="stepnum">{s.n}</span>
              <b>{s.title}</b>
              <span>{s.text}</span>
            </button>
          ))}
        </div>

        {configured === false && (
          <div className="setup">
            <h3>Database not connected yet</h3>
            <p>{setupMsg}</p>
            <p>1) Create a free MongoDB Atlas cluster and copy its connection string.<br />2) Set <code>MONGODB_URI</code> in <code>.env.local</code> locally, or in Vercel / Netlify environment variables when deployed.<br />3) Restart / redeploy. See README.md for the full steps.</p>
          </div>
        )}
        {error && <div className="setup"><p>{error}</p></div>}

        {stats && (
          <div className="stats">
            <div className="stat"><div className="n">{stats.totalRequisitions}</div><div className="l">Total requisitions</div></div>
            <div className="stat"><div className="n">{stats.booked}</div><div className="l">Booked</div></div>
            <div className="stat"><div className="n">{stats.inFollowUp}</div><div className="l">In follow-up</div></div>
            <div className="stat"><div className="n">{stats.referred}</div><div className="l">Referred</div></div>
            <div className="stat"><div className="n">{stats.activePartners}</div><div className="l">Active partners</div></div>
            <div className="stat warn"><div className="n">{stats.followUpsDue}</div><div className="l">Follow-ups due · {stats.followUpsOverdue} overdue</div></div>
            <div className="stat"><div className="n">{stats.totalPeople}</div><div className="l">People / contacts</div></div>
            <div className="stat"><div className="n">{stats.placed}</div><div className="l">Candidates placed</div></div>
          </div>
        )}

        <div id="followups" className="anchor" />
        {due.length > 0 && (
          <div className="due">
            <h3>Follow-ups due</h3>
            <ul>
              {due.slice(0, 8).map((t) => (
                <li key={t._id}>{t.type} — {reqById[t.requisitionId] ? `${reqById[t.requisitionId].company} · ${reqById[t.requisitionId].role}` : "Requisition"} — next follow-up {fmtDate(t.nextFollowUpDate)} {t.notes ? `· ${t.notes}` : ""}</li>
              ))}
            </ul>
          </div>
        )}

        {/* ---- 1 · PEOPLE & CONNECTIONS FIRST (v3) ---- */}
        <section id="people" className="card anchor">
          <div className="sectionhead">
            <div>
              <h2>People &amp; Connections</h2>
              <p className="sub">Every contact person across all companies — find them, connect with them, keep the relationship warm.</p>
            </div>
            <button className="btn" onClick={() => setPersonForm({ connectionStatus: "To Find" })}>+ Add person</button>
          </div>

          {toEstablish.length > 0 && (
            <div className="callout">
              <b>Still to establish: {toEstablish.length} {toEstablish.length === 1 ? "person" : "people"}</b>
              <span> — {toEstablish.slice(0, 4).map((p) => p.name).join(", ")}{toEstablish.length > 4 ? ` and ${toEstablish.length - 4} more` : ""}. Find them, then reach out.</span>
              <button className="linkbtn" onClick={() => { setShowToEstablish(true); setPersonStatus(""); }}>Show only these →</button>
            </div>
          )}

          <div className="chips">
            <button className={personStatus === "" && !showToEstablish ? "chip active" : "chip"} onClick={() => { setPersonStatus(""); setShowToEstablish(false); }}>All · {people.length}</button>
            {CONN_STATUSES.map((s) => (
              <button key={s} className={personStatus === s ? "chip active" : "chip"} onClick={() => { setPersonStatus(s); setShowToEstablish(false); }}>{s} · {statusCounts[s] || 0}</button>
            ))}
            <button className={showToEstablish ? "chip active warn" : "chip warn"} onClick={() => { setShowToEstablish(!showToEstablish); setPersonStatus(""); }}>Still to establish</button>
          </div>

          <div className="toolbar">
            <input placeholder="Search name, company, role or email…" value={peopleSearch} onChange={(e) => setPeopleSearch(e.target.value)} />
            <select value={personCompany} onChange={(e) => setPersonCompany(e.target.value)}><option value="">All companies</option>{companies.map((c) => <option key={c}>{c}</option>)}</select>
          </div>

          <div className="peoplegrid">
            {filteredPeople.map((p) => (
              <div className="personcard" key={p._id}>
                <div className="personhead">
                  <div>
                    <b>{p.name}</b>
                    <div className="meta">{p.role || "—"} · {p.company}</div>
                  </div>
                  <span className={statusClass(p.connectionStatus)}>{p.connectionStatus}</span>
                </div>
                <div className="contactbtns">
                  {p.email && <a className="cbtn" href={`mailto:${p.email}`}>Email</a>}
                  {p.phone && <a className="cbtn" href={`tel:${p.phone}`}>Call</a>}
                  {p.whatsapp && <a className="cbtn" href={waLink(p.whatsapp)} target="_blank" rel="noreferrer">WhatsApp</a>}
                  {p.linkedin && <a className="cbtn" href={p.linkedin.startsWith("http") ? p.linkedin : `https://${p.linkedin}`} target="_blank" rel="noreferrer">LinkedIn</a>}
                  {!p.email && !p.phone && !p.whatsapp && !p.linkedin && <span className="meta">No contact details yet</span>}
                </div>
                {p.notes && <p className="pnotes">{p.notes}</p>}
                <div className="meta">
                  {p.requisitionId && reqById[p.requisitionId] ? `Linked: ${reqById[p.requisitionId].company} · ${reqById[p.requisitionId].role}` : "Not linked to a requisition yet"}
                </div>
                <div className="personactions">
                  <button className="linkbtn" onClick={() => setPersonForm(p)}>Edit</button>
                  <button className="linkbtn" onClick={() => remove("people", p._id)}>Delete</button>
                </div>
              </div>
            ))}
          </div>
          {filteredPeople.length === 0 && <p className="empty">No people match. Add a contact person for a company — even before there is a requisition.</p>}
        </section>

        {/* ---- 2 · PIPELINE ---- */}
        <section id="pipeline" className="card anchor">
          <div className="sectionhead">
            <div>
              <h2>Pipeline</h2>
              <p className="sub">New → Contacting → Booked → Shortlisting → Referred → Closed. Click a card to open its detail, contacts, follow-ups and shortlist.</p>
            </div>
            <button className="btn" onClick={() => setReqForm({ source: "Facebook", status: "New", priority: "Medium", headcount: 1, receivedDate: new Date().toISOString().slice(0, 10) })}>+ New requisition</button>
          </div>
          <div className="toolbar">
            <input placeholder="Search company, role or location…" value={reqSearch} onChange={(e) => setReqSearch(e.target.value)} />
            <select value={source} onChange={(e) => setSource(e.target.value)}><option value="">All sources</option>{SOURCES.map((s) => <option key={s}>{s}</option>)}</select>
          </div>
          <div className="board">
            {STAGES.map((stage) => (
              <div className="col" key={stage}>
                <h4>{stage} · {filteredReqs.filter((r) => r.status === stage).length}</h4>
                {filteredReqs.filter((r) => r.status === stage).map((r) => (
                  <div className="req" key={r._id} onClick={() => openDetail(r)}>
                    <b>{r.company}</b><span className={`pill ${r.priority === "High" ? "high" : r.priority === "Low" ? "low" : "medium"}`}>{r.priority}</span>
                    <div className="meta">{r.role} · {r.source} · {r.headcount} opening{r.headcount > 1 ? "s" : ""}</div>
                    <div className="meta">{r.location || ""} · Received {fmtDate(r.receivedDate)}</div>
                  </div>
                ))}
              </div>
            ))}
          </div>
          {filteredReqs.length === 0 && <p className="empty">No requisitions yet — add your first one from Facebook, WhatsApp, Instagram or LinkedIn.</p>}
        </section>

        {/* ---- 3 · CANDIDATES ---- */}
        <section id="candidates" className="card anchor">
          <div className="sectionhead">
            <div>
              <h2>Candidates</h2>
              <p className="sub">Shortlist candidates for a requisition and track them to referral and placement.</p>
            </div>
            <button className="btn" onClick={() => setCandForm({ status: "Shortlisted" })}>+ Add candidate</button>
          </div>
          <div className="toolbar">
            <input placeholder="Search name, role or email…" value={candSearch} onChange={(e) => setCandSearch(e.target.value)} />
            <select value={candStatus} onChange={(e) => setCandStatus(e.target.value)}><option value="">All statuses</option>{CAND_STATUSES.map((s) => <option key={s}>{s}</option>)}</select>
          </div>
          <div style={{ overflowX: "auto" }}>
            <table>
              <thead><tr><th>Name</th><th>Role / Skills</th><th>Experience</th><th>Contact</th><th>Status</th><th>Requisition</th><th></th></tr></thead>
              <tbody>
                {filteredCands.map((c) => (
                  <tr key={c._id}>
                    <td><b>{c.name}</b></td>
                    <td>{c.role || "—"}<br />{(c.skills || []).map((s) => <span className="tag" key={s}>{s}</span>)}</td>
                    <td>{c.experienceYears != null ? `${c.experienceYears} yrs` : "—"}</td>
                    <td>{c.email && <><a href={`mailto:${c.email}`}>{c.email}</a><br /></>}{c.phone && <a href={`tel:${c.phone}`}>{c.phone}</a>}{c.resumeLink && <><br /><a href={c.resumeLink} target="_blank" rel="noreferrer">Resume / LinkedIn</a></>}</td>
                    <td><span className="pill">{c.status}</span></td>
                    <td>{c.requisitionId && reqById[c.requisitionId] ? `${reqById[c.requisitionId].company} · ${reqById[c.requisitionId].role}` : "—"}</td>
                    <td><button className="linkbtn" onClick={() => setCandForm({ ...c, skillsText: (c.skills || []).join(", ") })}>Edit</button> <button className="linkbtn" onClick={() => remove("candidates", c._id)}>Delete</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {filteredCands.length === 0 && <p className="empty">No candidates yet.</p>}
        </section>
      </main>

      {/* Requisition form */}
      {reqForm && (
        <div className="modal-back" onClick={() => setReqForm(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>{reqForm._id ? "Edit requisition" : "New requisition"}</h2>
            <form onSubmit={saveReq}>
              <div className="grid2">
                <div><label>Company *</label><input required value={reqForm.company || ""} onChange={(e) => setReqForm({ ...reqForm, company: e.target.value })} /></div>
                <div><label>Role / Title *</label><input required value={reqForm.role || ""} onChange={(e) => setReqForm({ ...reqForm, role: e.target.value })} /></div>
                <div><label>Source</label><select value={reqForm.source || "Other"} onChange={(e) => setReqForm({ ...reqForm, source: e.target.value })}>{SOURCES.map((s) => <option key={s}>{s}</option>)}</select></div>
                <div><label>Source link</label><input value={reqForm.sourceLink || ""} onChange={(e) => setReqForm({ ...reqForm, sourceLink: e.target.value })} placeholder="Facebook post / WhatsApp / job link" /></div>
                <div><label>Headcount</label><input type="number" min={1} value={reqForm.headcount ?? 1} onChange={(e) => setReqForm({ ...reqForm, headcount: Number(e.target.value) })} /></div>
                <div><label>Budget / Salary</label><input value={reqForm.budget || ""} onChange={(e) => setReqForm({ ...reqForm, budget: e.target.value })} /></div>
                <div><label>Location</label><input value={reqForm.location || ""} onChange={(e) => setReqForm({ ...reqForm, location: e.target.value })} /></div>
                <div><label>Priority</label><select value={reqForm.priority || "Medium"} onChange={(e) => setReqForm({ ...reqForm, priority: e.target.value })}><option>Low</option><option>Medium</option><option>High</option></select></div>
                <div><label>Received date</label><input type="date" value={(reqForm.receivedDate || "").slice(0, 10)} onChange={(e) => setReqForm({ ...reqForm, receivedDate: e.target.value })} /></div>
                <div><label>Status</label><select value={reqForm.status || "New"} onChange={(e) => setReqForm({ ...reqForm, status: e.target.value })}>{STAGES.map((s) => <option key={s}>{s}</option>)}</select></div>
              </div>
              <label>Skills (comma separated)</label><input value={reqForm.skillsText ?? (reqForm.skills || []).join(", ")} onChange={(e) => setReqForm({ ...reqForm, skillsText: e.target.value })} placeholder="React, Node.js, TypeScript" />
              <label>Notes</label><textarea rows={3} value={reqForm.notes || ""} onChange={(e) => setReqForm({ ...reqForm, notes: e.target.value })} />
              <div className="actions"><button type="button" className="btn secondary" onClick={() => setReqForm(null)}>Cancel</button><button className="btn" type="submit">Save requisition</button></div>
            </form>
          </div>
        </div>
      )}

      {/* Person form */}
      {personForm && (
        <div className="modal-back" onClick={() => setPersonForm(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>{personForm._id ? "Edit person" : "Add person / contact"}</h2>
            <form onSubmit={savePerson}>
              <div className="grid2">
                <div><label>Name *</label><input required value={personForm.name || ""} onChange={(e) => setPersonForm({ ...personForm, name: e.target.value })} /></div>
                <div><label>Role</label><input value={personForm.role || ""} onChange={(e) => setPersonForm({ ...personForm, role: e.target.value })} placeholder="HR Manager, CTO…" /></div>
                <div><label>Company *</label><input required value={personForm.company || ""} onChange={(e) => setPersonForm({ ...personForm, company: e.target.value })} /></div>
                <div><label>Connection status</label><select value={personForm.connectionStatus || "To Find"} onChange={(e) => setPersonForm({ ...personForm, connectionStatus: e.target.value })}>{CONN_STATUSES.map((s) => <option key={s}>{s}</option>)}</select></div>
                <div><label>Email</label><input type="email" value={personForm.email || ""} onChange={(e) => setPersonForm({ ...personForm, email: e.target.value })} /></div>
                <div><label>Phone</label><input value={personForm.phone || ""} onChange={(e) => setPersonForm({ ...personForm, phone: e.target.value })} /></div>
                <div><label>WhatsApp</label><input value={personForm.whatsapp || ""} onChange={(e) => setPersonForm({ ...personForm, whatsapp: e.target.value })} placeholder="+880…" /></div>
                <div><label>LinkedIn</label><input value={personForm.linkedin || ""} onChange={(e) => setPersonForm({ ...personForm, linkedin: e.target.value })} placeholder="https://linkedin.com/in/…" /></div>
              </div>
              <label>Linked requisition</label>
              <select value={personForm.requisitionId || ""} onChange={(e) => setPersonForm({ ...personForm, requisitionId: e.target.value || undefined })}>
                <option value="">None yet</option>
                {reqs.map((r) => <option key={r._id} value={r._id}>{r.company} · {r.role}</option>)}
              </select>
              <label>Notes</label><textarea rows={3} value={personForm.notes || ""} onChange={(e) => setPersonForm({ ...personForm, notes: e.target.value })} placeholder="How you found them, who introduced you…" />
              <div className="actions"><button type="button" className="btn secondary" onClick={() => setPersonForm(null)}>Cancel</button><button className="btn" type="submit">Save person</button></div>
            </form>
          </div>
        </div>
      )}

      {/* Candidate form */}
      {candForm && (
        <div className="modal-back" onClick={() => setCandForm(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>{candForm._id ? "Edit candidate" : "Add candidate"}</h2>
            <form onSubmit={saveCand}>
              <div className="grid2">
                <div><label>Name *</label><input required value={candForm.name || ""} onChange={(e) => setCandForm({ ...candForm, name: e.target.value })} /></div>
                <div><label>Role / Skills title</label><input value={candForm.role || ""} onChange={(e) => setCandForm({ ...candForm, role: e.target.value })} /></div>
                <div><label>Experience (years)</label><input type="number" min={0} value={candForm.experienceYears ?? ""} onChange={(e) => setCandForm({ ...candForm, experienceYears: e.target.value === "" ? undefined : Number(e.target.value) })} /></div>
                <div><label>Status</label><select value={candForm.status || "Shortlisted"} onChange={(e) => setCandForm({ ...candForm, status: e.target.value })}>{CAND_STATUSES.map((s) => <option key={s}>{s}</option>)}</select></div>
                <div><label>Email</label><input type="email" value={candForm.email || ""} onChange={(e) => setCandForm({ ...candForm, email: e.target.value })} /></div>
                <div><label>Phone</label><input value={candForm.phone || ""} onChange={(e) => setCandForm({ ...candForm, phone: e.target.value })} /></div>
                <div><label>LinkedIn</label><input value={candForm.linkedin || ""} onChange={(e) => setCandForm({ ...candForm, linkedin: e.target.value })} /></div>
                <div><label>Resume link</label><input value={candForm.resumeLink || ""} onChange={(e) => setCandForm({ ...candForm, resumeLink: e.target.value })} /></div>
              </div>
              <label>Skills (comma separated)</label><input value={candForm.skillsText ?? (candForm.skills || []).join(", ")} onChange={(e) => setCandForm({ ...candForm, skillsText: e.target.value })} />
              <label>Linked requisition</label>
              <select value={candForm.requisitionId || ""} onChange={(e) => setCandForm({ ...candForm, requisitionId: e.target.value || undefined })}>
                <option value="">None yet</option>
                {reqs.map((r) => <option key={r._id} value={r._id}>{r.company} · {r.role}</option>)}
              </select>
              <div className="actions"><button type="button" className="btn secondary" onClick={() => setCandForm(null)}>Cancel</button><button className="btn" type="submit">Save candidate</button></div>
            </form>
          </div>
        </div>
      )}

      {/* Requisition detail */}
      {detail && (
        <div className="modal-back" onClick={() => setDetail(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>{detail.company} — {detail.role}</h2>
            <p style={{ color: "var(--muted)" }}>{detail.source} · {detail.headcount} opening{detail.headcount > 1 ? "s" : ""} · {detail.location || ""} · {detail.budget || ""} · Received {fmtDate(detail.receivedDate)}</p>
            <p>{(detail.skills || []).map((s) => <span className="tag" key={s}>{s}</span>)}</p>
            {detail.notes && <p>{detail.notes}</p>}
            <label>Move stage</label>
            <select value={detail.status} onChange={(e) => moveStage(detail, e.target.value)}>{STAGES.map((s) => <option key={s}>{s}</option>)}</select>

            <h3 style={{ marginTop: 20 }}>Contacts</h3>
            {detailPeople.length === 0 && <p style={{ color: "var(--muted)" }}>No contact person yet — add one and link it to this requisition.</p>}
            {detailPeople.map((p) => (
              <div key={p._id} style={{ padding: "8px 0", borderBottom: "1px solid var(--line)" }}>
                <b>{p.name}</b> · {p.role || ""} · <span className={statusClass(p.connectionStatus)}>{p.connectionStatus}</span><br />
                {p.email && <a href={`mailto:${p.email}`}>{p.email}</a>} {p.whatsapp && <a href={waLink(p.whatsapp)} target="_blank" rel="noreferrer">WhatsApp</a>} {p.phone && <a href={`tel:${p.phone}`}>{p.phone}</a>}
                {p.linkedin && <> · <a href={p.linkedin.startsWith("http") ? p.linkedin : `https://${p.linkedin}`} target="_blank" rel="noreferrer">LinkedIn</a></>}
                {p.notes && <div style={{ fontSize: 13, color: "var(--muted)" }}>{p.notes}</div>}
                <div style={{ fontSize: 13, color: "var(--muted)" }}>Touch history: {detailTouch.filter((t) => t.personId === p._id).length} follow-up(s) with this person</div>
              </div>
            ))}
            <button className="btn secondary small" style={{ marginTop: 10 }} onClick={() => setPersonForm({ company: detail.company, requisitionId: detail._id, connectionStatus: "To Contact" })}>+ Add contact for this company</button>

            <h3 style={{ marginTop: 20 }}>Follow-up timeline</h3>
            <ul className="timeline">
              {detailTouch.map((t) => (
                <li key={t._id}><b>{t.type}</b> · {fmtDate(t.date)} {t.notes ? `— ${t.notes}` : ""}<br /><span style={{ color: "var(--muted)", fontSize: 13 }}>Next follow-up: {fmtDate(t.nextFollowUpDate)}</span></li>
              ))}
            </ul>
            {detailTouch.length === 0 && <p style={{ color: "var(--muted)" }}>No follow-ups logged yet.</p>}
            {tpForm ? (
              <form onSubmit={saveTouchpoint}>
                <div className="grid2">
                  <div><label>Type</label><select value={tpForm.type} onChange={(e) => setTpForm({ ...tpForm, type: e.target.value })}><option>Email</option><option>WhatsApp</option><option>Phone Call</option></select></div>
                  <div><label>Date</label><input type="date" value={tpForm.date} onChange={(e) => setTpForm({ ...tpForm, date: e.target.value })} /></div>
                  <div><label>Contact person</label><select value={tpForm.personId} onChange={(e) => setTpForm({ ...tpForm, personId: e.target.value })}><option value="">—</option>{detailPeople.map((p) => <option key={p._id} value={p._id}>{p.name}</option>)}</select></div>
                  <div><label>Next follow-up date</label><input type="date" value={tpForm.nextFollowUpDate} onChange={(e) => setTpForm({ ...tpForm, nextFollowUpDate: e.target.value })} /></div>
                </div>
                <label>Notes</label><textarea rows={2} value={tpForm.notes} onChange={(e) => setTpForm({ ...tpForm, notes: e.target.value })} />
                <div className="actions"><button type="button" className="btn secondary" onClick={() => setTpForm(null)}>Cancel</button><button className="btn" type="submit">Log follow-up</button></div>
              </form>
            ) : (
              <button className="btn small" onClick={() => setTpForm({ type: "WhatsApp", date: new Date().toISOString().slice(0, 10), notes: "", nextFollowUpDate: "", personId: "" })}>+ Log follow-up</button>
            )}

            <h3 style={{ marginTop: 20 }}>Shortlisted candidates</h3>
            {detailCands.map((c) => (
              <div key={c._id} style={{ display: "flex", justifyContent: "space-between", padding: "8px 0", borderBottom: "1px solid var(--line)" }}>
                <span><b>{c.name}</b> · {c.role || ""} <span className="pill">{c.status}</span></span>
                <button className="linkbtn" onClick={() => setCandForm({ ...c, skillsText: (c.skills || []).join(", ") })}>Edit</button>
              </div>
            ))}
            {detailCands.length === 0 && <p style={{ color: "var(--muted)" }}>No candidates shortlisted for this requisition yet.</p>}
            <button className="btn secondary small" style={{ marginTop: 10 }} onClick={() => setCandForm({ status: "Shortlisted", requisitionId: detail._id })}>+ Shortlist candidate</button>

            <div className="actions">
              <button className="btn danger" onClick={() => remove("requisitions", detail._id)}>Delete requisition</button>
              <button className="btn secondary" onClick={() => setReqForm({ ...detail, skillsText: (detail.skills || []).join(", ") })}>Edit</button>
              <button className="btn" onClick={() => setDetail(null)}>Close</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
