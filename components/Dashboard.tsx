"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { ActivityDTO, CandidateDTO, CompanyDTO, PersonDTO, ReportDTO, RequisitionDTO, StatsDTO, TaskDTO, TouchpointDTO } from "@/lib/types";

const STAGES = ["New", "Contacting", "Booked", "Shortlisting", "Referred", "Closed"];
const SOURCES = ["Facebook", "WhatsApp", "Instagram", "LinkedIn", "Other"];
const CONN_STATUSES = ["To Find", "To Contact", "Connecting", "Connected", "Active Partner", "Dormant"];
const CAND_STATUSES = ["Shortlisted", "Sent as Referral", "Placed", "Rejected"];
const TOUCH_TYPES = ["Email", "WhatsApp", "Phone Call", "Meeting"];
const REPLY_STATUSES = ["Waiting for reply", "Replied", "No reply yet"];

// 6-step guided flow for ONE requisition — the answer to "what happens next?"
// (shown in the requisition detail modal, not on the page itself)
const FLOW_STEPS = [
  { n: 1, title: "Collect requisition", hint: "Company, role and source are saved." },
  { n: 2, title: "Find who to contact", hint: "Add the contact person at this company." },
  { n: 3, title: "Establish connection", hint: "Reach out and log the first follow-up." },
  { n: 4, title: "Follow up & book", hint: "Keep following up until the company books it." },
  { n: 5, title: "Shortlist candidates", hint: "Add candidates that match the required skills." },
  { n: 6, title: "Send referral / Placed", hint: "Send a candidate as a referral, then mark it Placed." },
];

const NEXT_STAGE_MEANING: Record<string, string> = {
  New: "Start reaching out to the contact person",
  Contacting: "Company agreed — the requisition is booked",
  Booked: "Start shortlisting candidates for this role",
  Shortlisting: "Send candidates to the company as referrals",
  Referred: "Close it — placed, or done with this one",
};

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
  const digits = v.replace(/\D/g, "");
  return `https://wa.me/${digits}`;
}
function asList(v: string) {
  return v.split(",").map((s) => s.trim()).filter(Boolean);
}
function statusClass(s: string) {
  return "pill " + s.toLowerCase().replace(/[^a-z]+/g, "-");
}
// Stage category pill: New blue, Contacting amber, Booked/Shortlisting/
// Referred emerald, Closed gray.
function stagePillClass(s: string) {
  const m: Record<string, string> = { New: "stage-new", Contacting: "stage-contacting", Booked: "stage-booked", Shortlisting: "stage-shortlisting", Referred: "stage-referred", Closed: "stage-closed" };
  return "pill " + (m[s] || "");
}
function stageColor(s: string) {
  const m: Record<string, string> = { New: "#7C3AED", Contacting: "#B45309", Booked: "#059669", Shortlisting: "#059669", Referred: "#059669", Closed: "#6B7280" };
  return m[s] || "#6B7280";
}
// Company names match case-insensitively, ignoring extra spaces —
// "BJIT", "bjit" and " BJIT " are the same company. Same rule the
// backend auto-attach uses, so the banner and the detail view agree.
function sameCompany(a?: string, b?: string) {
  return !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();
}
function normSkill(s: string) {
  return s.trim().toLowerCase();
}
function skillOverlap(a: string[], b: string[]) {
  const setB = new Set(b.map(normSkill));
  return a.filter((s) => setB.has(normSkill(s)));
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { ...init, headers: { "Content-Type": "application/json", ...(init?.headers || {}) } });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || `Request failed (${r.status})`);
  return j as T;
}
async function safeApi<T>(url: string): Promise<T | null> {
  try {
    return await api<T>(url);
  } catch {
    return null;
  }
}

type TpForm = {
  _id?: string;
  type: string;
  date: string;
  notes: string;
  outcome: string;
  nextStep: string;
  replyStatus: string;
  nextFollowUpDate: string;
  personId: string;
  requisitionId: string;
};

export default function Dashboard() {
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [setupMsg, setSetupMsg] = useState("");
  const [error, setError] = useState("");
  const [stats, setStats] = useState<StatsDTO | null>(null);
  const [reqs, setReqs] = useState<RequisitionDTO[]>([]);
  const [people, setPeople] = useState<PersonDTO[]>([]);
  const [candidates, setCandidates] = useState<CandidateDTO[]>([]);
  const [due, setDue] = useState<TouchpointDTO[]>([]);
  const [allTouch, setAllTouch] = useState<TouchpointDTO[]>([]);
  const [tasks, setTasks] = useState<TaskDTO[]>([]);
  const [report, setReport] = useState<ReportDTO | null>(null);
  const [companies, setCompanies] = useState<CompanyDTO[]>([]);
  const [activity, setActivity] = useState<ActivityDTO[]>([]);
  const [reqSearch, setReqSearch] = useState("");
  const [peopleSearch, setPeopleSearch] = useState("");
  const [candSearch, setCandSearch] = useState("");
  const [source, setSource] = useState("");
  const [personStatus, setPersonStatus] = useState("");
  const [personCompany, setPersonCompany] = useState("");
  const [showToEstablish, setShowToEstablish] = useState(false);
  const [candStatus, setCandStatus] = useState("");
  const [nav, setNav] = useState("dashboard");
  const [viewMode, setViewMode] = useState<"table" | "pipeline" | "list">("table");
  const [stageFilter, setStageFilter] = useState<string>("New");
  const [companySearch, setCompanySearch] = useState("");

  const [reqForm, setReqForm] = useState<Partial<RequisitionDTO> & { skillsText?: string; tagsText?: string } | null>(null);
  const [personForm, setPersonForm] = useState<Partial<PersonDTO> | null>(null);
  const [candForm, setCandForm] = useState<Partial<CandidateDTO> & { skillsText?: string } | null>(null);
  const [taskForm, setTaskForm] = useState<{ title: string; priority: string; dueDate: string; assignedTo: string; relatedId: string } | null>(null);
  const [detail, setDetail] = useState<RequisitionDTO | null>(null);
  const [detailPeople, setDetailPeople] = useState<PersonDTO[]>([]);
  const [detailTouch, setDetailTouch] = useState<TouchpointDTO[]>([]);
  const [detailCands, setDetailCands] = useState<CandidateDTO[]>([]);
  const [tpForm, setTpForm] = useState<TpForm | null>(null);
  const [personDetail, setPersonDetail] = useState<PersonDTO | null>(null);
  const [personDetailTouch, setPersonDetailTouch] = useState<TouchpointDTO[]>([]);
  const [personDetailReqs, setPersonDetailReqs] = useState<RequisitionDTO[]>([]);
  const [companyDetail, setCompanyDetail] = useState<CompanyDTO | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importKind, setImportKind] = useState<"requisitions" | "people">("requisitions");
  const [importPreview, setImportPreview] = useState<Record<string, string>[]>([]);
  const [importResult, setImportResult] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const s = await api<{ configured?: boolean; stats?: StatsDTO; error?: string }>("/api/stats");
      if (s.configured === false) {
        setConfigured(false);
        setSetupMsg(s.error || "Database not configured.");
        setLoading(false);
        return;
      }
      setConfigured(true);
      if (s.stats) setStats(s.stats);
      const [r, p, c, d, all, tk, rp, co, ac] = await Promise.all([
        safeApi<{ items: RequisitionDTO[] }>("/api/requisitions"),
        safeApi<{ items: PersonDTO[] }>("/api/people"),
        safeApi<{ items: CandidateDTO[] }>("/api/candidates"),
        safeApi<{ items: TouchpointDTO[] }>("/api/touchpoints?due=true"),
        safeApi<{ items: TouchpointDTO[] }>("/api/touchpoints"),
        safeApi<{ items: TaskDTO[] }>("/api/tasks"),
        safeApi<{ report: ReportDTO }>("/api/reports"),
        safeApi<{ items: CompanyDTO[] }>("/api/companies"),
        safeApi<{ items: ActivityDTO[] }>("/api/activity"),
      ]);
      if (r) setReqs(r.items || []);
      if (p) setPeople(p.items || []);
      if (c) setCandidates(c.items || []);
      if (d) setDue(d.items || []);
      if (all) setAllTouch(all.items || []);
      if (tk) setTasks(tk.items || []);
      if (rp) setReport(rp.report);
      if (co) setCompanies(co.items || []);
      if (ac) setActivity(ac.items || []);
      setLoading(false);
    } catch (e) {
      setError(String(e));
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const openDetail = useCallback(async (req: RequisitionDTO) => {
    setDetail(req);
    // Clear the previous requisition's people/notes so the detail view
    // never briefly shows stale contact data while the new one loads.
    setDetailPeople([]);
    setDetailTouch([]);
    setDetailCands([]);
    try {
      const j = await api<{ people: PersonDTO[]; touchpoints: TouchpointDTO[]; candidates: CandidateDTO[] }>(`/api/requisitions/${req._id}`);
      setDetailPeople(j.people || []);
      setDetailTouch(j.touchpoints || []);
      setDetailCands(j.candidates || []);
    } catch { /* detail still shows the requisition itself */ }
  }, []);

  const openPersonDetail = useCallback(async (p: PersonDTO) => {
    setPersonDetail(p);
    try {
      const j = await api<{ touchpoints: TouchpointDTO[]; requisitions: RequisitionDTO[]; companyRequisitions: RequisitionDTO[] }>(`/api/people/${p._id}`);
      setPersonDetailTouch(j.touchpoints || []);
      setPersonDetailReqs([...(j.requisitions || []), ...(j.companyRequisitions || [])].filter((r, i, a) => a.findIndex((x) => x._id === r._id) === i));
    } catch { /* person card still shows */ }
  }, []);

  // ---- Step-by-step flow for one requisition ----
  const reqFlow = useCallback((req: RequisitionDTO) => {
    const linked = people.filter((p) => p.requisitionId === req._id);
    // A contact person of the same company counts even when they were
    // linked to a different requisition of that company (auto-attach).
    const contacts = linked.length > 0 ? linked : people.filter((p) => sameCompany(p.company, req.company));
    const connected = contacts.some((p) => ["Connected", "Active Partner"].includes(p.connectionStatus));
    const touches = allTouch.filter((t) => t.requisitionId === req._id);
    const cands = candidates.filter((c) => c.requisitionId === req._id);
    const booked = ["Booked", "Shortlisting", "Referred", "Closed"].includes(req.status);
    const referred = cands.some((c) => ["Sent as Referral", "Placed"].includes(c.status)) || ["Referred", "Closed"].includes(req.status);
    const done = [true, contacts.length > 0, connected, booked, cands.length > 0, referred];
    let current = done.findIndex((d) => !d);
    if (current === -1) current = 5;
    const next = [
      { label: "Requisition collected — now find who to contact.", cta: "Add contact person", act: "person" },
      { label: "Find who to contact at this company.", cta: "Add contact person", act: "person" },
      { label: "Establish the connection — log your first follow-up.", cta: "Log follow-up", act: "touch" },
      { label: "Follow up, then move it to Booked.", cta: "Log follow-up", act: "touch" },
      { label: "Shortlist a candidate for this role.", cta: "Shortlist candidate", act: "candidate" },
      { label: "Send a candidate as a referral.", cta: "Send referral", act: "refer" },
    ][current];
    return { done, current, next, contacts, touches, cands, allDone: done.every(Boolean) };
  }, [people, allTouch, candidates]);

  function doNextStep(req: RequisitionDTO) {
    const f = reqFlow(req);
    if (f.allDone) return;
    if (f.next.act === "person") setPersonForm({ company: req.company, requisitionId: req._id, connectionStatus: "To Contact" });
    else if (f.next.act === "touch") setTpForm({ type: "WhatsApp", date: new Date().toISOString().slice(0, 10), notes: "", outcome: "", nextStep: "", replyStatus: "Waiting for reply", nextFollowUpDate: "", personId: f.contacts[0]?._id || "", requisitionId: req._id });
    else if (f.next.act === "candidate") setCandForm({ status: "Shortlisted", requisitionId: req._id });
    else if (f.next.act === "refer") sendReferral(req);
  }

  async function sendReferral(req: RequisitionDTO) {
    const cand = candidates.find((c) => c.requisitionId === req._id && c.status === "Shortlisted")
      || candidates.find((c) => c.requisitionId === req._id);
    if (!cand) { setCandForm({ status: "Shortlisted", requisitionId: req._id }); return; }
    await api(`/api/candidates/${cand._id}`, { method: "PUT", body: JSON.stringify({ status: "Sent as Referral" }) });
    await moveStage(req, "Referred");
  }

  async function moveStage(req: RequisitionDTO, status: string) {
    await api(`/api/requisitions/${req._id}`, { method: "PUT", body: JSON.stringify({ status }) });
    load(); if (detail?._id === req._id) openDetail({ ...req, status });
  }
  function nextStageOf(status: string) {
    const i = STAGES.indexOf(status);
    return i >= 0 && i < STAGES.length - 1 ? STAGES[i + 1] : null;
  }

  // ---- Today: auto-generated to-dos from live data ----
  const today = useMemo(() => {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const endOfToday = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    const overdue = allTouch.filter((t) => t.nextFollowUpDate && new Date(t.nextFollowUpDate) < startOfToday);
    const dueToday = allTouch.filter((t) => t.nextFollowUpDate && new Date(t.nextFollowUpDate) >= startOfToday && new Date(t.nextFollowUpDate) < endOfToday);
    const waiting = allTouch.filter((t) => t.replyStatus === "Waiting for reply" && new Date(t.date) <= now).slice(0, 10);
    const newReqs = reqs.filter((r) => r.status === "New");
    const deadlineSoon = reqs.filter((r) => r.deadline && r.status !== "Closed" && new Date(r.deadline) < new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000));
    const openTasks = tasks.filter((t) => !t.done);
    return { overdue, dueToday, waiting, newReqs, deadlineSoon, openTasks };
  }, [allTouch, reqs, tasks]);

  // Search + source filter first; the stage tabs filter on top of it.
  const searchedReqs = useMemo(() => reqs.filter((r) => {
    if (source && r.source !== source) return false;
    if (reqSearch && !`${r.company} ${r.role} ${r.location || ""} ${(r.skills || []).join(" ")} ${(r.tags || []).join(" ")}`.toLowerCase().includes(reqSearch.toLowerCase())) return false;
    return true;
  }), [reqs, source, reqSearch]);

  // Live counts for the stage tabs (respect search/source, not the stage tab itself).
  const stageCounts = useMemo(() => {
    const counts: Record<string, number> = { All: searchedReqs.length };
    for (const s of STAGES) counts[s] = searchedReqs.filter((r) => r.status === s).length;
    return counts;
  }, [searchedReqs]);

  const filteredReqs = useMemo(() => searchedReqs.filter((r) => stageFilter === "All" || r.status === stageFilter), [searchedReqs, stageFilter]);

  // Dashboard "Recently added": the 5 newest requisitions, newest first.
  const recentReqs = useMemo(() => {
    const q = reqSearch.trim().toLowerCase();
    return [...reqs]
      .sort((a, b) => new Date(b.createdAt || b.updatedAt || 0).getTime() - new Date(a.createdAt || a.updatedAt || 0).getTime())
      .filter((r) => !q || `${r.company} ${r.role}`.toLowerCase().includes(q))
      .slice(0, 5);
  }, [reqs, reqSearch]);

  const filteredPeople = useMemo(() => people.filter((p) => {
    if (personStatus && p.connectionStatus !== personStatus) return false;
    if (personCompany && p.company !== personCompany) return false;
    if (showToEstablish && !["To Find", "To Contact", "Connecting"].includes(p.connectionStatus)) return false;
    if (peopleSearch && !`${p.name} ${p.company} ${p.role || ""} ${p.email || ""}`.toLowerCase().includes(peopleSearch.toLowerCase())) return false;
    return true;
  }), [people, personStatus, personCompany, showToEstablish, peopleSearch]);

  const filteredCands = useMemo(() => candidates.filter((c) => {
    if (candStatus && c.status !== candStatus) return false;
    if (candSearch && !`${c.name} ${c.role || ""} ${c.email || ""} ${(c.skills || []).join(" ")}`.toLowerCase().includes(candSearch.toLowerCase())) return false;
    return true;
  }), [candidates, candStatus, candSearch]);

  const filteredCompanies = useMemo(() => companies.filter((c) =>
    !companySearch || c.company.toLowerCase().includes(companySearch.toLowerCase())
  ), [companies, companySearch]);

  const companiesList = useMemo(() => [...new Set(people.map((p) => p.company))].sort(), [people]);
  const reqById = useMemo(() => Object.fromEntries(reqs.map((r) => [r._id, r])), [reqs]);
  const personById = useMemo(() => Object.fromEntries(people.map((p) => [p._id, p])), [people]);
  const toEstablish = useMemo(() => people.filter((p) => ["To Find", "To Contact", "Connecting"].includes(p.connectionStatus)), [people]);

  // Requisitions stuck at Step 2: a New requisition with no contact person
  // found yet for the company — these must shout at the top of the dashboard.
  // A person counts as attached when linked directly OR by company match
  // (the same rule the backend auto-attach uses).
  const needsContact = useMemo(() => reqs.filter((r) => {
    if (r.status !== "New") return false;
    return !people.some((p) => p.requisitionId === r._id || sameCompany(p.company, r.company));
  }), [reqs, people]);
  function openAddContact(req: RequisitionDTO) {
    setPersonForm({ company: req.company, requisitionId: req._id, connectionStatus: "To Contact" });
  }
  const statusCounts = useMemo(() => {
    const m: Record<string, number> = {};
    for (const p of people) m[p.connectionStatus] = (m[p.connectionStatus] || 0) + 1;
    return m;
  }, [people]);

  // Skill matching: candidates whose skills overlap a requisition's skills.
  const matchingFor = useCallback((req: RequisitionDTO) => {
    const need = (req.skills || []).map(normSkill);
    if (need.length === 0) return [];
    return candidates
      .map((c) => ({ c, match: skillOverlap(c.skills || [], need), pct: need.length ? Math.round((skillOverlap(c.skills || [], need).length / need.length) * 100) : 0 }))
      .filter((x) => x.match.length > 0)
      .sort((a, b) => b.match.length - a.match.length || b.pct - a.pct);
  }, [candidates]);

  async function saveReq(e: React.FormEvent) {
    e.preventDefault();
    if (!reqForm) return;
    const payload = { ...reqForm, skills: asList(reqForm.skillsText || (reqForm.skills || []).join(", ")), tags: asList(reqForm.tagsText || (reqForm.tags || []).join(", ")) };
    delete (payload as Record<string, unknown>).skillsText;
    delete (payload as Record<string, unknown>).tagsText;
    if (reqForm._id) await api(`/api/requisitions/${reqForm._id}`, { method: "PUT", body: JSON.stringify(payload) });
    else await api("/api/requisitions", { method: "POST", body: JSON.stringify(payload) });
    setReqForm(null); load();
  }
  async function savePerson(e: React.FormEvent) {
    e.preventDefault();
    if (!personForm) return;
    if (personForm._id) await api(`/api/people/${personForm._id}`, { method: "PUT", body: JSON.stringify(personForm) });
    else await api("/api/people", { method: "POST", body: JSON.stringify(personForm) });
    setPersonForm(null); load(); if (detail) openDetail(detail);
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
    if (!tpForm) return;
    const payload = { ...tpForm, personId: tpForm.personId || undefined, requisitionId: tpForm.requisitionId || undefined, nextFollowUpDate: tpForm.nextFollowUpDate || undefined };
    if (tpForm._id) await api(`/api/touchpoints/${tpForm._id}`, { method: "PUT", body: JSON.stringify(payload) });
    else await api("/api/touchpoints", { method: "POST", body: JSON.stringify(payload) });
    setTpForm(null); load(); if (detail) openDetail(detail); if (personDetail) openPersonDetail(personDetail);
  }
  async function saveTask(e: React.FormEvent) {
    e.preventDefault();
    if (!taskForm || !taskForm.title.trim()) return;
    const rel = reqs.find((r) => r._id === taskForm.relatedId);
    await api("/api/tasks", { method: "POST", body: JSON.stringify({ title: taskForm.title.trim(), priority: taskForm.priority, dueDate: taskForm.dueDate || undefined, assignedTo: taskForm.assignedTo || undefined, relatedType: rel ? "requisition" : "general", relatedId: rel ? rel._id : undefined, relatedLabel: rel ? `${rel.company} · ${rel.role}` : undefined }) });
    setTaskForm(null); load();
  }
  async function toggleTask(t: TaskDTO) {
    await api(`/api/tasks/${t._id}`, { method: "PUT", body: JSON.stringify({ done: !t.done }) });
    load();
  }
  async function remove(kind: "requisitions" | "people" | "candidates" | "tasks" | "touchpoints", id: string) {
    if (!confirm("Delete this record? This cannot be undone.")) return;
    await api(`/api/${kind}/${id}`, { method: "DELETE" });
    load(); if (kind === "requisitions") setDetail(null);
  }
  function scrollTo(id: string) {
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth" });
  }

  function parseCSV(text: string): Record<string, string>[] {
    const splitLine = (line: string) => {
      const out: string[] = []; let cur = ""; let q = false;
      for (const ch of line) {
        if (ch === '"') q = !q;
        else if (ch === "," && !q) { out.push(cur); cur = ""; }
        else cur += ch;
      }
      out.push(cur);
      return out.map((s) => s.trim().replace(/^"|"$/g, ""));
    };
    const lines = text.split(/\r?\n/).filter((l) => l.trim());
    if (!lines.length) return [];
    const headers = splitLine(lines[0]).map((h) => h.toLowerCase().replace(/[^a-z]/g, ""));
    const fieldMap: Record<string, string> = {
      company: "company", role: "role", title: "role", source: "source", sourcelink: "sourceLink",
      headcount: "headcount", skills: "skills", budget: "budget", salary: "budget", location: "location",
      priority: "priority", receiveddate: "receivedDate", date: "receivedDate", status: "status",
      notes: "notes", assignedto: "assignedTo", assignee: "assignedTo", deadline: "deadline", tags: "tags",
      name: "name", email: "email", phone: "phone", whatsapp: "whatsapp", linkedin: "linkedin",
      connectionstatus: "connectionStatus",
    };
    return lines.slice(1).map((l) => {
      const vals = splitLine(l);
      const row: Record<string, string> = {};
      headers.forEach((h, i) => { const f = fieldMap[h]; if (f) row[f] = vals[i] || ""; });
      return row;
    });
  }
  async function handleImportFile(f: File) {
    const text = await f.text();
    setImportPreview(parseCSV(text).filter((r) => Object.values(r).some(Boolean)));
    setImportResult("");
  }
  async function runImport() {
    const j = await api<{ imported: number; errors: string[] }>("/api/import", { method: "POST", body: JSON.stringify({ kind: importKind, rows: importPreview }) });
    setImportResult(`Imported ${j.imported} ${importKind}. ${j.errors.length ? "Errors: " + j.errors.slice(0, 5).join(" | ") : ""}`);
    setImportPreview([]);
    load();
  }

  const reportMax = report ? Math.max(1, ...Object.values(report.bySource), ...Object.values(report.byStage)) : 1;
  const monthMax = report ? Math.max(1, ...report.monthly.map((m) => m.requisitions)) : 1;

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brandmark">PR</span>
          <div>
            <b>PR Partner</b>
            <span>Relation Management</span>
          </div>
        </div>
        <nav className="sidenav">
          {[
            { id: "dashboard", label: "Dashboard" },
            { id: "today", label: "Today" },
            { id: "requisitions", label: "Requisitions" },
            { id: "people", label: "People" },
            { id: "candidates", label: "Candidates" },
            { id: "companies", label: "Companies" },
            { id: "reports", label: "Reports" },
          ].map((n) => (
            <button key={n.id} className={nav === n.id ? "navitem active" : "navitem"} onClick={() => { setNav(n.id); window.scrollTo({ top: 0 }); }}>
              {n.label}
              {n.id === "today" && (today.overdue.length + today.dueToday.length > 0) && <span className="navcount">{today.overdue.length + today.dueToday.length}</span>}
              {n.id === "requisitions" && needsContact.length > 0 && <span className="navcount">{needsContact.length}</span>}
            </button>
          ))}
        </nav>
        <button className="btn" style={{ width: "100%" }} onClick={() => setReqForm({ source: "Facebook", status: "New", priority: "Medium", headcount: 1, receivedDate: new Date().toISOString().slice(0, 10) })}>+ New requisition</button>
        <button className="btn secondary" style={{ width: "100%", marginTop: 8 }} onClick={() => { setImportOpen(true); setImportPreview([]); setImportResult(""); }}>Import CSV</button>
        <div className="sidefoot">
          <span>{reqs.length} requisitions · {people.length} people</span>
        </div>
      </aside>

      <div className="main">
      <div className="page">
      {loading ? (
        <div className="loadingbox" role="status">Loading your requisitions…</div>
      ) : (
        <>
      {nav === "dashboard" && (
        <>
      <header className="dashhead">
        <div>
          <div className="kicker">PR · Partner Relation Management</div>
          <h1>Hi, welcome back</h1>
          <p className="hero-sub" style={{ marginTop: 8 }}>Here&rsquo;s what needs your attention today.</p>
        </div>
        <div className="headsearch">
          <input placeholder="Search company, role, skill…" value={reqSearch} onChange={(e) => setReqSearch(e.target.value)} />
          <button className="btn" onClick={() => setReqForm({ source: "Facebook", status: "New", priority: "Medium", headcount: 1, receivedDate: new Date().toISOString().slice(0, 10) })}>+ New requisition</button>
        </div>
      </header>

      {needsContact.length > 0 && (
        <div className="needscontact" role="alert">
          <div className="needscontact-main">
            <span className="needscontact-badge">!</span>
            <div>
              <b>{needsContact.length} {needsContact.length === 1 ? "company needs" : "companies need"} a contact person</b>
              <span className="needscontact-sub"> — {needsContact.map((r) => `${r.company} (${r.role})`).join(", ")} — Step 2: find who to contact at each company before you can follow up or book it.</span>
            </div>
          </div>
          <div className="needscontact-btns">
            {needsContact.map((r) => (
              <button key={r._id} className="btn small" onClick={() => openAddContact(r)}>+ Add contact person — {r.company}</button>
            ))}
          </div>
        </div>
      )}

      <div className="stagecards four">
        {["New", "Contacting", "Booked", "Referred"].map((stage) => (
          <div className="stagecard" key={stage}>
            <div className="n">{reqs.filter((r) => r.status === stage).length}</div>
            <div className="l">{stage}{stage === "Referred" ? ` · Placed ${stats?.placed ?? 0}` : ""}</div>
          </div>
        ))}
      </div>
      <p className="meta" style={{ margin: "-8px 0 20px" }}>Shortlisting {reqs.filter((r) => r.status === "Shortlisting").length} · Closed {reqs.filter((r) => r.status === "Closed").length} · {people.length} people · {candidates.length} candidates</p>

      {configured === false && (
        <div className="setup">
          <h3>Database not connected yet</h3>
          <p>{setupMsg}</p>
          <p>1) Create a free MongoDB Atlas cluster and copy its connection string.<br />2) Set <code>MONGODB_URI</code> in <code>.env.local</code> locally, or in Vercel / Netlify environment variables when deployed.<br />3) Restart / redeploy. See README.md for the full steps.</p>
        </div>
      )}
      {error && <div className="setup"><p>{error}</p></div>}

      {/* ---- RECENTLY ADDED — the 5 newest requisitions ---- */}
      <section className="card">
        <div className="sectionhead">
          <div>
            <h2>Recently added</h2>
            <p className="sub">The newest requisitions — click one to see its status and next step.</p>
          </div>
          <button className="linkbtn" onClick={() => setNav("requisitions")}>View all requisitions →</button>
        </div>
        {recentReqs.length === 0 && <p className="empty">No requisitions yet — add your first one.</p>}
        <div className="recentlist">
          {recentReqs.map((r) => {
            const f = reqFlow(r);
            return (
              <div className="recentrow" key={r._id} onClick={() => openDetail(r)}>
                <div>
                  <b>{r.company}</b>
                  <div className="meta">{r.role} · {r.source} · Received {fmtDate(r.receivedDate)}</div>
                </div>
                <span className={stagePillClass(r.status)}>{r.status}</span>
                <div className="recentnext">Step {f.current + 1} of 6 · {f.allDone ? "Done — referral sent" : f.next.label}</div>
              </div>
            );
          })}
        </div>
      </section>
        </>
      )}

      {/* ---- TODAY — its own view ---- */}
      {nav === "today" && (
        <section className="card anchor" id="today">
          <div className="sectionhead">
            <div>
              <h2>Today — what to do</h2>
              <p className="sub">Follow-ups due, overdue, waiting for a reply, and new requisitions — in priority order.</p>
            </div>
            <button className="btn" onClick={() => setTaskForm({ title: "", priority: "Medium", dueDate: new Date().toISOString().slice(0, 10), assignedTo: "", relatedId: "" })}>+ Add to-do</button>
          </div>
          <div className="todaygrid">
            <div className="todaycol overdue">
              <h4>Overdue · {today.overdue.length}</h4>
              {today.overdue.slice(0, 5).map((t) => (
                <div key={t._id} className="todayitem" onClick={() => { const r = reqById[t.requisitionId || ""]; if (r) openDetail(r); }}>
                  <b>{t.type}</b> — {t.personId && personById[t.personId] ? personById[t.personId].name : (t.requisitionId && reqById[t.requisitionId] ? reqById[t.requisitionId].company : "Follow-up")} · due {fmtDate(t.nextFollowUpDate)}
                </div>
              ))}
              {today.overdue.length === 0 && <p className="meta">Nothing overdue. Good.</p>}
            </div>
            <div className="todaycol">
              <h4>Due today · {today.dueToday.length}</h4>
              {today.dueToday.slice(0, 5).map((t) => (
                <div key={t._id} className="todayitem" onClick={() => { const r = reqById[t.requisitionId || ""]; if (r) openDetail(r); }}>
                  <b>{t.type}</b> — {t.personId && personById[t.personId] ? personById[t.personId].name : (t.requisitionId && reqById[t.requisitionId] ? reqById[t.requisitionId].company : "Follow-up")}
                </div>
              ))}
              {today.dueToday.length === 0 && <p className="meta">No follow-ups due today.</p>}
            </div>
            <div className="todaycol">
              <h4>Waiting for reply · {today.waiting.length}</h4>
              {today.waiting.slice(0, 5).map((t) => (
                <div key={t._id} className="todayitem">
                  <b>{t.type}</b> — {t.personId && personById[t.personId] ? personById[t.personId].name : (t.requisitionId && reqById[t.requisitionId] ? reqById[t.requisitionId].company : "—")} · {fmtDate(t.date)}
                  {t.outcome && <div className="meta">They said: {t.outcome}</div>}
                </div>
              ))}
              {today.waiting.length === 0 && <p className="meta">Nobody waiting for a reply.</p>}
            </div>
            <div className="todaycol">
              <h4>New requisitions · {today.newReqs.length}</h4>
              {today.newReqs.slice(0, 5).map((r) => (
                <div key={r._id} className="todayitem" onClick={() => openDetail(r)}>
                  <b>{r.company} — {r.role}</b>
                </div>
              ))}
              {today.newReqs.length === 0 && <p className="meta">No new requisitions.</p>}
            </div>
          </div>

          {/* To-do list */}
          <h3 style={{ marginTop: 18 }}>To-do list</h3>
          {taskForm && (
            <form onSubmit={saveTask} className="taskform">
              <input required placeholder="What needs doing? e.g. Call HR at Acme" value={taskForm.title} onChange={(e) => setTaskForm({ ...taskForm, title: e.target.value })} />
              <select value={taskForm.priority} onChange={(e) => setTaskForm({ ...taskForm, priority: e.target.value })}><option>High</option><option>Medium</option><option>Low</option></select>
              <input type="date" value={taskForm.dueDate} onChange={(e) => setTaskForm({ ...taskForm, dueDate: e.target.value })} />
              <input placeholder="Assign to (e.g. office manager)" value={taskForm.assignedTo} onChange={(e) => setTaskForm({ ...taskForm, assignedTo: e.target.value })} />
              <select value={taskForm.relatedId} onChange={(e) => setTaskForm({ ...taskForm, relatedId: e.target.value })}>
                <option value="">No requisition</option>
                {reqs.map((r) => <option key={r._id} value={r._id}>{r.company} · {r.role}</option>)}
              </select>
              <button className="btn small" type="submit">Add</button>
              <button type="button" className="btn secondary small" onClick={() => setTaskForm(null)}>Cancel</button>
            </form>
          )}
          {today.openTasks.length === 0 && !taskForm && <p className="meta">No open to-dos. Add one above.</p>}
          {today.openTasks.map((t) => (
            <div key={t._id} className="taskrow">
              <input type="checkbox" checked={t.done} onChange={() => toggleTask(t)} />
              <span className={t.done ? "taskdone" : ""}><b>{t.title}</b></span>
              <span className={`pill ${t.priority === "High" ? "high" : t.priority === "Low" ? "low" : "medium"}`}>{t.priority}</span>
              <span className="meta">{t.dueDate ? `Due ${fmtDate(t.dueDate)}` : "No due date"}</span>
              {t.assignedTo && <span className="meta">→ {t.assignedTo}</span>}
              {t.relatedLabel && <span className="meta">{t.relatedLabel}</span>}
              <button className="linkbtn" onClick={() => remove("tasks", t._id)}>Delete</button>
            </div>
          ))}
          {tasks.filter((t) => t.done).slice(0, 5).map((t) => (
            <div key={t._id} className="taskrow done">
              <input type="checkbox" checked onChange={() => toggleTask(t)} />
              <span className="taskdone">{t.title}</span>
              <span className="meta">Done</span>
            </div>
          ))}
          {due.length > 0 && (
            <p className="meta" style={{ marginTop: 10 }}>{due.length} follow-up(s) due overall — see the columns above.</p>
          )}
        </section>
      )}

      {/* ---- REPORTS — its own view ---- */}
      {nav === "reports" && (
        <section className="card anchor" id="reports">
          <div className="sectionhead">
            <div>
              <h2>Reports</h2>
              <p className="sub">Weekly / monthly summary, sources, conversion and placements — from live MongoDB data.</p>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <a className="btn secondary" href="/api/reports?format=csv">Download CSV</a>
              <button className="btn" onClick={() => window.print()}>Print report</button>
            </div>
          </div>
          {!report && <p className="empty">No report data yet — add requisitions and candidates first.</p>}
          {report && (
            <>
              <h3>Conversion — New → Booked → Referred → Placed</h3>
              <div className="funnel">
                {[
                  { label: "New requisitions", n: report.conversion.newCount, pct: 100 },
                  { label: "Booked", n: report.conversion.booked, pct: report.conversion.newToBookedPct },
                  { label: "Referred", n: report.conversion.referred, pct: report.conversion.bookedToReferredPct },
                  { label: "Placed", n: report.conversion.placed, pct: report.conversion.referredToPlacedPct },
                ].map((s) => (
                  <div key={s.label} className="funnelrow">
                    <span className="funnellabel">{s.label} · {s.n}</span>
                    <div className="bar"><div className="barfill" style={{ width: `${Math.max(s.pct, 2)}%` }} /></div>
                    <span className="meta">{s.pct}%</span>
                  </div>
                ))}
              </div>

              <div className="reportgrid">
                <div>
                  <h3>Requisitions by source</h3>
                  {Object.entries(report.bySource).map(([k, v]) => (
                    <div key={k} className="barrow">
                      <span className="barlabel">{k}</span>
                      <div className="bar"><div className="barfill" style={{ width: `${(v / reportMax) * 100}%` }} /></div>
                      <b>{v}</b>
                    </div>
                  ))}
                  <h3 style={{ marginTop: 20 }}>Requisitions by stage</h3>
                  {Object.entries(report.byStage).map(([k, v]) => (
                    <div key={k} className="barrow">
                      <span className="barlabel">{k}</span>
                      <div className="bar"><div className="barfill" style={{ width: `${(v / reportMax) * 100}%`, background: stageColor(k) }} /></div>
                      <b>{v}</b>
                    </div>
                  ))}
                </div>
                <div>
                  <h3>Last 6 months</h3>
                  {report.monthly.map((m) => (
                    <div key={m.month} className="barrow">
                      <span className="barlabel">{m.month}</span>
                      <div className="bar"><div className="barfill" style={{ width: `${(m.requisitions / monthMax) * 100}%` }} /></div>
                      <b>{m.requisitions} req · {m.placed} placed</b>
                    </div>
                  ))}
                  <h3 style={{ marginTop: 20 }}>Placements by company</h3>
                  {report.placementsByCompany.length === 0 && <p className="meta">No placements yet.</p>}
                  <table>
                    <thead><tr><th>Company</th><th>Requisitions</th><th>Referred</th><th>Placed</th></tr></thead>
                    <tbody>
                      {report.placementsByCompany.map((c) => (
                        <tr key={c.company}><td><b>{c.company}</b></td><td>{c.requisitions}</td><td>{c.referred}</td><td>{c.placed}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <h3 style={{ marginTop: 20 }}>Recent activity</h3>
              {activity.length === 0 && <p className="meta">No activity logged yet.</p>}
              <ul className="activity">
                {activity.slice(0, 5).map((a) => (
                  <li key={a._id}><b>{a.action}</b>{a.entityLabel ? ` — ${a.entityLabel}` : ""}{a.details ? ` · ${a.details}` : ""} <span className="meta">· {fmtDate(a.createdAt)}</span></li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}

      {/* ---- COMPANIES / PARTNER PROFILES — its own view ---- */}
      {nav === "companies" && (
        <section className="card anchor" id="companies">
          <div className="sectionhead">
            <div>
              <h2>Companies</h2>
              <p className="sub">One profile per company — every requisition, contact and placement, plus Active Partner vs Dormant.</p>
            </div>
          </div>
          <div className="toolbar">
            <input placeholder="Search company…" value={companySearch} onChange={(e) => setCompanySearch(e.target.value)} />
          </div>
          <div className="companygrid">
            {filteredCompanies.map((c) => (
              <div key={c.company} className="companycard" onClick={() => setCompanyDetail(c)}>
                <div className="personhead">
                  <b>{c.company}</b>
                  <span className={statusClass(c.partnerStatus === "Active Partner" ? "Active Partner" : "Dormant")}>{c.partnerStatus}</span>
                </div>
                <div className="meta">{c.requisitions} requisition(s) · {c.people} contact(s) · {c.placed} placed</div>
                <div className="meta">Contacts: {c.contacts.slice(0, 3).map((p) => p.name).join(", ")}{c.contacts.length > 3 ? ` +${c.contacts.length - 3} more` : ""}</div>
                <button className="linkbtn">Open profile →</button>
              </div>
            ))}
          </div>
          {filteredCompanies.length === 0 && <p className="empty">No companies yet — add a requisition or a person first.</p>}
        </section>
      )}

      {/* ---- PEOPLE & CONNECTIONS — its own view ---- */}
      {nav === "people" && (
      <section id="people" className="card anchor">
        <div className="sectionhead">
          <div>
            <h2>People &amp; Connections</h2>
            <p className="sub">Every contact person across all companies — find them, connect with them, keep the relationship warm. Click a card to see their full conversation history.</p>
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
          <select value={personCompany} onChange={(e) => setPersonCompany(e.target.value)}><option value="">All companies</option>{companiesList.map((c) => <option key={c}>{c}</option>)}</select>
        </div>

        <div className="peoplegrid">
          {filteredPeople.map((p) => {
            const notes = allTouch.filter((t) => t.personId === p._id);
            const last = notes[0];
            return (
              <div className="personcard" key={p._id} onClick={() => openPersonDetail(p)} style={{ cursor: "pointer" }}>
                <div className="personhead">
                  <div>
                    <b>{p.name}</b>
                    <div className="meta">{p.role || "—"} · {p.company}</div>
                  </div>
                  <span className={statusClass(p.connectionStatus)}>{p.connectionStatus}</span>
                </div>
                <div className="contactbtns" onClick={(e) => e.stopPropagation()}>
                  {p.email && <a className="cbtn" href={`mailto:${p.email}`}>Email</a>}
                  {p.phone && <a className="cbtn" href={`tel:${p.phone}`}>Call</a>}
                  {p.whatsapp && <a className="cbtn" href={waLink(p.whatsapp)} target="_blank" rel="noreferrer">WhatsApp</a>}
                  {p.linkedin && <a className="cbtn" href={p.linkedin.startsWith("http") ? p.linkedin : `https://${p.linkedin}`} target="_blank" rel="noreferrer">LinkedIn</a>}
                  {!p.email && !p.phone && !p.whatsapp && !p.linkedin && <span className="meta">No contact details yet</span>}
                </div>
                {p.notes && <p className="pnotes">{p.notes}</p>}
                <div className="meta">
                  {notes.length > 0 ? `${notes.length} conversation note(s) · last: ${last.type} ${fmtDate(last.date)}` : "No conversation notes yet — click to add one."}
                </div>
                <div className="meta">
                  {p.requisitionId && reqById[p.requisitionId] ? `Linked: ${reqById[p.requisitionId].company} · ${reqById[p.requisitionId].role}` : "Not linked to a requisition yet"}
                </div>
                <div className="personactions" onClick={(e) => e.stopPropagation()}>
                  <button className="linkbtn" onClick={() => setPersonForm(p)}>Edit</button>
                  <button className="linkbtn" onClick={() => remove("people", p._id)}>Delete</button>
                </div>
              </div>
            );
          })}
        </div>
        {filteredPeople.length === 0 && <p className="empty">No people match. Add a contact person for a company — even before there is a requisition.</p>}
      </section>)}

      {/* ---- REQUISITIONS — its own view, New first ---- */}
      {nav === "requisitions" && (
      <section id="requisitions" className="anchor">
        <div className="viewhead">
          <h1>Requisitions</h1>
          <button className="btn" onClick={() => setReqForm({ source: "Facebook", status: "New", priority: "Medium", headcount: 1, receivedDate: new Date().toISOString().slice(0, 10) })}>+ New requisition</button>
        </div>
        <div className="stagetabs" role="tablist" aria-label="Filter requisitions by stage">
          {["All", ...STAGES].map((s) => (
            <button key={s} className={stageFilter === s ? "stagetab active" : "stagetab"} onClick={() => setStageFilter(s)}>
              {s !== "All" && <span className="dot" style={{ background: stageColor(s) }} />}
              {s}<span className="count">{stageCounts[s] ?? 0}</span>
            </button>
          ))}
        </div>
        <div className="toolbar">
          <div className="viewtoggle">
            <button className={viewMode === "table" ? "active" : ""} onClick={() => setViewMode("table")}>Table</button>
            <button className={viewMode === "pipeline" ? "active" : ""} onClick={() => setViewMode("pipeline")}>Pipeline</button>
            <button className={viewMode === "list" ? "active" : ""} onClick={() => setViewMode("list")}>List</button>
          </div>
          <input placeholder="Search company, role, skill…" value={reqSearch} onChange={(e) => setReqSearch(e.target.value)} />
          <select value={source} onChange={(e) => setSource(e.target.value)}><option value="">All sources</option>{SOURCES.map((s) => <option key={s}>{s}</option>)}</select>
        </div>
        {viewMode === "table" && filteredReqs.length > 0 && (
          <div className="reqtablewrap">
            <table className="reqtable">
              <thead><tr><th>Company</th><th>Contact person</th><th>Stage</th><th>Next step</th><th>Action</th></tr></thead>
              <tbody>
                {filteredReqs.map((r) => {
                  const f = reqFlow(r);
                  const next = nextStageOf(r.status);
                  const contact = f.contacts[0];
                  return (
                    <tr key={r._id} onClick={() => openDetail(r)}>
                      <td><b>{r.company}</b><div className="meta">{r.role} · {r.source}{r.location ? ` · ${r.location}` : ""} · {r.headcount} opening{r.headcount > 1 ? "s" : ""}</div></td>
                      <td>
                        {contact ? (
                          <><b>{contact.name}</b><div className="meta">{contact.role || contact.connectionStatus}</div></>
                        ) : (
                          <><span className="nocontact">— No contact yet</span><br /><button className="linkbtn" onClick={(e) => { e.stopPropagation(); openAddContact(r); }}>+ Add contact person</button></>
                        )}
                      </td>
                      <td><span className={stagePillClass(r.status)}>{r.status}</span></td>
                      <td><div className="nextcell">Step {f.current + 1} of 6 · {FLOW_STEPS[f.current].title}</div><div className="meta">{f.allDone ? "Done — referral sent" : f.next.label}</div><div className="meta">{daysAgo(r.stageUpdatedAt || r.updatedAt)} day(s) in {r.status}{r.deadline ? ` · due ${fmtDate(r.deadline)}` : ""}</div></td>
                      <td className="rowactions">
                        {f.next.act === "person" && !f.allDone && <button className="btn small" onClick={(e) => { e.stopPropagation(); openAddContact(r); }}>+ Add contact person</button>}
                        {next && <button className="btn secondary small" onClick={(e) => { e.stopPropagation(); moveStage(r, next); }}>Move to {next} →</button>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <div className={viewMode === "pipeline" ? "board" : "board hidden"}>
          {STAGES.filter((stage) => stageFilter === "All" || stage === stageFilter).map((stage) => (
            <div className="col" key={stage}>
              <h4>{stage} · {filteredReqs.filter((r) => r.status === stage).length}</h4>
              {filteredReqs.filter((r) => r.status === stage).map((r) => {
                const f = reqFlow(r);
                const next = nextStageOf(r.status);
                return (
                  <div className="req" key={r._id} onClick={() => openDetail(r)}>
                    <b>{r.company}</b><span className={`pill ${r.priority === "High" ? "high" : r.priority === "Low" ? "low" : "medium"}`}>{r.priority}</span>
                    <div className="meta">{r.role} · {r.source} · {r.headcount} opening{r.headcount > 1 ? "s" : ""}</div>
                    <div className="meta">{r.location || ""} · Received {fmtDate(r.receivedDate)}</div>
                    <div className="meta">Step {f.current + 1} of 6 · {FLOW_STEPS[f.current].title}</div>
                    <div className="meta">{daysAgo(r.stageUpdatedAt || r.updatedAt)} day(s) in {r.status}{r.assignedTo ? ` · ${r.assignedTo}` : ""}{r.deadline ? ` · due ${fmtDate(r.deadline)}` : ""}</div>
                    {(r.tags || []).map((t) => <span className="tag" key={t}>{t}</span>)}
                    <div className="meta" style={{ color: "var(--brand)", fontWeight: 700 }}>Next: {f.allDone ? "Done — referral sent" : f.next.label}</div>
                    {f.next.act === "person" && !f.allDone && (
                      <div className="nextaction">
                        <b>Next: Find who to contact at this company.</b>
                        <button className="btn small" onClick={(e) => { e.stopPropagation(); openAddContact(r); }}>+ Add contact person</button>
                      </div>
                    )}
                    {next && (
                      <button className="btn small" style={{ marginTop: 8 }} onClick={(e) => { e.stopPropagation(); moveStage(r, next); }}>
                        Move to {next} →
                      </button>
                    )}
                    <div className="meta" style={{ fontSize: 11 }}>{next ? NEXT_STAGE_MEANING[r.status] : "Closed — finished."}</div>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        {viewMode === "list" && filteredReqs.length > 0 && (
          <div className="listview">
            {filteredReqs.map((r) => {
              const f = reqFlow(r);
              return (
                <div className="listrow" key={r._id} onClick={() => openDetail(r)}>
                  <div><b>{r.company} — {r.role}</b><div className="meta">{r.source} · {r.headcount} opening{r.headcount > 1 ? "s" : ""} · Received {fmtDate(r.receivedDate)} · Step {f.current + 1} of 6 — {f.allDone ? "Done" : f.next.label}</div></div>
                  <span className={stagePillClass(r.status)}>{r.status}</span>
                </div>
              );
            })}
          </div>
        )}
        {filteredReqs.length === 0 && (
          <div className="emptycard">
            {reqs.length === 0 ? (
              <>
                <h3>No requisitions yet</h3>
                <p>Add your first one — where did it come from, who&apos;s the contact, what role do they need filled?</p>
                <button className="btn" onClick={() => setReqForm({ source: "Facebook", status: "New", priority: "Medium", headcount: 1, receivedDate: new Date().toISOString().slice(0, 10) })}>+ Add requisition</button>
              </>
            ) : (
              <>
                <h3>No requisitions in {stageFilter === "All" ? "this filter" : stageFilter}</h3>
                <p>Try a different stage, search or source.</p>
                <button className="btn secondary" onClick={() => { setStageFilter("All"); setReqSearch(""); setSource(""); }}>Show all requisitions</button>
              </>
            )}
          </div>
        )}
      </section>)}

      {/* ---- CANDIDATES — its own view ---- */}
      {nav === "candidates" && (
      <section id="candidates" className="card anchor">
        <div className="sectionhead">
          <div>
            <h2>Candidates</h2>
            <p className="sub">Shortlist candidates for a requisition and track them to referral and placement. Open a requisition to see which candidates match its skills.</p>
          </div>
          <button className="btn" onClick={() => setCandForm({ status: "Shortlisted" })}>+ Add candidate</button>
        </div>
        <div className="toolbar">
          <input placeholder="Search name, role, skill or email…" value={candSearch} onChange={(e) => setCandSearch(e.target.value)} />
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
                  <td><span className={statusClass(c.status)}>{c.status}</span></td>
                  <td>{c.requisitionId && reqById[c.requisitionId] ? `${reqById[c.requisitionId].company} · ${reqById[c.requisitionId].role}` : "—"}</td>
                  <td><button className="linkbtn" onClick={() => setCandForm({ ...c, skillsText: (c.skills || []).join(", ") })}>Edit</button> <button className="linkbtn" onClick={() => remove("candidates", c._id)}>Delete</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {filteredCands.length === 0 && <p className="empty">No candidates yet.</p>}
      </section>)}
        </>
      )}

      {/* Requisition form */}
      {reqForm && (
        <div className="modal-back" onClick={() => setReqForm(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>{reqForm._id ? "Edit requisition" : "New requisition"}</h2>
            <p className="meta">Step 1 of 6 — collect the requisition. After saving, the dashboard will tell you the next step: find who to contact at this company.</p>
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
                <div><label>Assigned to (team member)</label><input value={reqForm.assignedTo || ""} onChange={(e) => setReqForm({ ...reqForm, assignedTo: e.target.value })} placeholder="e.g. office manager" /></div>
                <div><label>Deadline</label><input type="date" value={(reqForm.deadline || "").slice(0, 10)} onChange={(e) => setReqForm({ ...reqForm, deadline: e.target.value })} /></div>
              </div>
              <label>Skills (comma separated)</label><input value={reqForm.skillsText ?? (reqForm.skills || []).join(", ")} onChange={(e) => setReqForm({ ...reqForm, skillsText: e.target.value })} placeholder="React, Node.js, TypeScript" />
              <label>Tags (comma separated)</label><input value={reqForm.tagsText ?? (reqForm.tags || []).join(", ")} onChange={(e) => setReqForm({ ...reqForm, tagsText: e.target.value })} placeholder="urgent, tech, remote" />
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

      {/* Communication note form (add / edit) */}
      {tpForm && (
        <div className="modal-back" onClick={() => setTpForm(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>{tpForm._id ? "Edit communication note" : "Log a conversation"}</h2>
            <p className="meta">Who did you talk to, what did they say, what happens next? This becomes the conversation timeline for the person and the requisition.</p>
            <form onSubmit={saveTouchpoint}>
              <div className="grid2">
                <div><label>Type</label><select value={tpForm.type} onChange={(e) => setTpForm({ ...tpForm, type: e.target.value })}>{TOUCH_TYPES.map((t) => <option key={t}>{t}</option>)}</select></div>
                <div><label>Date</label><input type="date" value={tpForm.date} onChange={(e) => setTpForm({ ...tpForm, date: e.target.value })} /></div>
                <div><label>Who did you speak to?</label><select value={tpForm.personId} onChange={(e) => setTpForm({ ...tpForm, personId: e.target.value })}><option value="">—</option>{people.map((p) => <option key={p._id} value={p._id}>{p.name} · {p.company}</option>)}</select></div>
                <div><label>Reply status</label><select value={tpForm.replyStatus} onChange={(e) => setTpForm({ ...tpForm, replyStatus: e.target.value })}>{REPLY_STATUSES.map((s) => <option key={s}>{s}</option>)}</select></div>
                <div><label>Next follow-up date</label><input type="date" value={tpForm.nextFollowUpDate} onChange={(e) => setTpForm({ ...tpForm, nextFollowUpDate: e.target.value })} /></div>
                <div><label>Requisition</label><select value={tpForm.requisitionId} onChange={(e) => setTpForm({ ...tpForm, requisitionId: e.target.value })}><option value="">None</option>{reqs.map((r) => <option key={r._id} value={r._id}>{r.company} · {r.role}</option>)}</select></div>
              </div>
              <label>Summary — what was the conversation about?</label><textarea rows={2} value={tpForm.notes} onChange={(e) => setTpForm({ ...tpForm, notes: e.target.value })} placeholder="e.g. Discussed the React role, they need 2 developers by next month…" />
              <label>What did they say / promise?</label><textarea rows={2} value={tpForm.outcome} onChange={(e) => setTpForm({ ...tpForm, outcome: e.target.value })} placeholder="e.g. Will share the JD on WhatsApp tomorrow" />
              <label>Next step</label><input value={tpForm.nextStep} onChange={(e) => setTpForm({ ...tpForm, nextStep: e.target.value })} placeholder="e.g. Send 3 CVs by Thursday" />
              <div className="actions"><button type="button" className="btn secondary" onClick={() => setTpForm(null)}>Cancel</button><button className="btn" type="submit">Save note</button></div>
            </form>
          </div>
        </div>
      )}

      {/* Requisition detail — with the 6-step flow, next step, matching, timeline */}
      {detail && (() => {
        const f = reqFlow(detail);
        const matches = matchingFor(detail);
        const next = nextStageOf(detail.status);
        // Contacts for this requisition: the API already returns people
        // linked directly AND people of the same company (auto-attach);
        // fall back to the local company match while it loads.
        const contacts = detailPeople.length > 0 ? detailPeople : f.contacts;
        return (
        <div className="modal-back" onClick={() => setDetail(null)}>
          <div className="modal modalwide" onClick={(e) => e.stopPropagation()}>
            <h2>{detail.company} — {detail.role}</h2>
            <p style={{ margin: "4px 0 0" }}><span className={stagePillClass(detail.status)}>{detail.status}</span> <span className="meta">Step {f.current + 1} of 6 · {FLOW_STEPS[f.current].title} · {daysAgo(detail.stageUpdatedAt || detail.updatedAt)} day(s) in {detail.status}</span></p>

            {/* ---- Contact person — FIRST thing in the detail view ---- */}
            <div className="contactbox">
              <h3>Contact person</h3>
              {contacts.length === 0 ? (
                <div className="nocontact-alert">
                  <div>
                    <b>No contact person yet — find who to contact for this company.</b>
                    <div className="meta">This requisition is at Step 2 of 6. Add the contact person, then you can follow up and book it.</div>
                  </div>
                  <button className="btn" onClick={() => setPersonForm({ company: detail.company, requisitionId: detail._id, connectionStatus: "To Contact" })}>+ Add contact person</button>
                </div>
              ) : (
                <>
                  {contacts.map((p) => (
                    <div key={p._id} className="contactcard">
                      <div>
                        <b>{p.name}</b> · {p.role || "—"} · <span className={statusClass(p.connectionStatus)}>{p.connectionStatus}</span>
                        <div className="meta">
                          {p.email || "No email"}{p.phone ? ` · ${p.phone}` : ""}{p.whatsapp ? ` · WhatsApp ${p.whatsapp}` : ""}
                        </div>
                        {p.linkedin && <div className="meta"><a href={p.linkedin.startsWith("http") ? p.linkedin : `https://${p.linkedin}`} target="_blank" rel="noreferrer">LinkedIn profile →</a></div>}
                        {p.notes && <div className="meta">{p.notes}</div>}
                        <div className="meta">Touch history: {detailTouch.filter((t) => t.personId === p._id).length} conversation(s) with this person</div>
                      </div>
                      <div className="contactbtns">
                        {p.phone && <a className="cbtn" href={`tel:${p.phone}`}>Call</a>}
                        {p.whatsapp && <a className="cbtn" href={waLink(p.whatsapp)} target="_blank" rel="noreferrer">WhatsApp</a>}
                        {p.email && <a className="cbtn" href={`mailto:${p.email}`}>Email</a>}
                        {p.linkedin && <a className="cbtn" href={p.linkedin.startsWith("http") ? p.linkedin : `https://${p.linkedin}`} target="_blank" rel="noreferrer">LinkedIn</a>}
                        <button className="linkbtn" onClick={() => openPersonDetail(p)}>Full history →</button>
                      </div>
                    </div>
                  ))}
                  <p className="attached-note">✓ Already attached — just contact them.</p>
                </>
              )}
            </div>

            {/* ---- Requisition details — everything that was entered ---- */}
            <h3 style={{ marginTop: 20 }}>Requisition details</h3>
            <div className="detailgrid">
              <div><span>Company</span><b>{detail.company}</b></div>
              <div><span>Role</span><b>{detail.role}</b></div>
              <div><span>Source</span><b>{detail.source}</b></div>
              <div><span>Source link</span>{detail.sourceLink ? <a href={detail.sourceLink.startsWith("http") ? detail.sourceLink : `https://${detail.sourceLink}`} target="_blank" rel="noreferrer">Open link →</a> : <b>—</b>}</div>
              <div><span>Location</span><b>{detail.location || "—"}</b></div>
              <div><span>Openings</span><b>{detail.headcount}</b></div>
              <div><span>Priority</span><b>{detail.priority}</b></div>
              <div><span>Budget / Salary</span><b>{detail.budget || "—"}</b></div>
              <div><span>Skills</span>{(detail.skills || []).length > 0 ? (detail.skills || []).map((s) => <span className="tag" key={s}>{s}</span>) : <b>—</b>}</div>
              <div><span>Tags</span>{(detail.tags || []).length > 0 ? (detail.tags || []).map((t) => <span className="tag" key={t}>#{t}</span>) : <b>—</b>}</div>
              <div><span>Assigned to</span><b>{detail.assignedTo || "—"}</b></div>
              <div><span>Deadline</span><b>{detail.deadline ? fmtDate(detail.deadline) : "—"}</b></div>
              <div><span>Received date</span><b>{fmtDate(detail.receivedDate)}</b></div>
              <div><span>Days in stage</span><b>{daysAgo(detail.stageUpdatedAt || detail.updatedAt)} day(s) in {detail.status}</b></div>
              <div><span>Current stage</span><span className={stagePillClass(detail.status)}>{detail.status}</span></div>
              <div><span>Notes</span><b>{detail.notes || "—"}</b></div>
            </div>

            {/* Step-by-step progress */}
            <div className="stepper">
              {FLOW_STEPS.map((s, i) => (
                <div key={s.n} className={`stepbox ${f.done[i] ? "done" : i === f.current ? "current" : "todo"}`}>
                  <span className="stepnum">{f.done[i] ? "✓" : s.n}</span>
                  <b>{s.title}</b>
                  <span className="meta">{f.done[i] ? "Done" : i === f.current ? "Now" : s.hint}</span>
                </div>
              ))}
            </div>
            <div className="nextstep">
              <div>
                <b>{f.allDone ? "All steps done — referral sent." : `Step ${f.current + 1} of 6 — ${FLOW_STEPS[f.current].title}`}</b>
                <div className="meta">{f.allDone ? "This requisition has been through the whole flow." : f.next.label}</div>
              </div>
              {!f.allDone && <button className="btn" onClick={() => doNextStep(detail)}>{f.next.cta} →</button>}
            </div>

            <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", marginTop: 12 }}>
              <label style={{ margin: 0 }}>Stage: </label>
              <select style={{ width: "auto" }} value={detail.status} onChange={(e) => moveStage(detail, e.target.value)}>{STAGES.map((s) => <option key={s}>{s}</option>)}</select>
              <span className="meta">{daysAgo(detail.stageUpdatedAt || detail.updatedAt)} day(s) in {detail.status}</span>
              {next && <button className="btn small" onClick={() => moveStage(detail, next)}>Move to {next} →</button>}
              {next && <span className="meta">{NEXT_STAGE_MEANING[detail.status]}</span>}
            </div>

            <h3 style={{ marginTop: 20 }}>Communication timeline</h3>
            {detailTouch.length === 0 && <p style={{ color: "var(--muted)" }}>No conversations logged yet. Log every call, WhatsApp and email here — who you spoke to, what they said, and what happens next.</p>}
            <ul className="timeline">
              {detailTouch.map((t) => (
                <li key={t._id}>
                  <b>{t.type}</b> · {fmtDate(t.date)}{t.personId && personById[t.personId] ? ` · with ${personById[t.personId].name}` : ""}
                  <span className={`pill ${t.replyStatus === "Replied" ? "low" : t.replyStatus === "No reply yet" ? "high" : "medium"}`}>{t.replyStatus || "Waiting for reply"}</span>
                  {t.notes && <div>{t.notes}</div>}
                  {t.outcome && <div style={{ fontSize: 13 }}>They said / promised: {t.outcome}</div>}
                  {t.nextStep && <div style={{ fontSize: 13, color: "var(--brand)", fontWeight: 600 }}>Next step: {t.nextStep}</div>}
                  <div style={{ color: "var(--muted)", fontSize: 13 }}>Next follow-up: {fmtDate(t.nextFollowUpDate)}</div>
                  <div>
                    <button className="linkbtn" onClick={() => setTpForm({ _id: t._id, type: t.type, date: (t.date || "").slice(0, 10), notes: t.notes || "", outcome: t.outcome || "", nextStep: t.nextStep || "", replyStatus: t.replyStatus || "Waiting for reply", nextFollowUpDate: (t.nextFollowUpDate || "").slice(0, 10), personId: t.personId || "", requisitionId: t.requisitionId || "" })}>Edit</button>{" "}
                    <button className="linkbtn" onClick={() => remove("touchpoints", t._id)}>Delete</button>
                  </div>
                </li>
              ))}
            </ul>
            <button className="btn small" onClick={() => setTpForm({ type: "WhatsApp", date: new Date().toISOString().slice(0, 10), notes: "", outcome: "", nextStep: "", replyStatus: "Waiting for reply", nextFollowUpDate: "", personId: contacts[0]?._id || "", requisitionId: detail._id })}>+ Log a conversation</button>

            <h3 style={{ marginTop: 20 }}>Matching candidates</h3>
            <p className="meta">Candidates in your database whose skills match this role ({(detail.skills || []).join(", ") || "no skills listed"}).</p>
            {matches.length === 0 && <p style={{ color: "var(--muted)" }}>No matching candidates yet. Add candidates with matching skills, or shortlist one below.</p>}
            {matches.map(({ c, match, pct }) => (
              <div key={c._id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, padding: "8px 0", borderBottom: "1px solid var(--line)" }}>
                <span><b>{c.name}</b> · {c.role || ""} · <span className="pill">{pct}% match</span> {match.map((s) => <span className="tag" key={s}>{s}</span>)} <span className="pill">{c.status}</span></span>
                {c.requisitionId === detail._id
                  ? <span className="meta">Shortlisted for this role</span>
                  : <button className="linkbtn" onClick={async () => { await api(`/api/candidates/${c._id}`, { method: "PUT", body: JSON.stringify({ requisitionId: detail._id, status: "Shortlisted" }) }); load(); openDetail(detail); }}>Shortlist →</button>}
              </div>
            ))}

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
              <button className="btn secondary" onClick={() => setReqForm({ ...detail, skillsText: (detail.skills || []).join(", "), tagsText: (detail.tags || []).join(", ") })}>Edit</button>
              <button className="btn" onClick={() => setDetail(null)}>Close</button>
            </div>
          </div>
        </div>
        );
      })()}

      {/* Person detail — full communication history */}
      {personDetail && (
        <div className="modal-back" onClick={() => setPersonDetail(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>{personDetail.name}</h2>
            <p style={{ color: "var(--muted)" }}>{personDetail.role || ""} · {personDetail.company} · <span className={statusClass(personDetail.connectionStatus)}>{personDetail.connectionStatus}</span></p>
            <div className="contactbtns">
              {personDetail.email && <a className="cbtn" href={`mailto:${personDetail.email}`}>Email</a>}
              {personDetail.phone && <a className="cbtn" href={`tel:${personDetail.phone}`}>Call</a>}
              {personDetail.whatsapp && <a className="cbtn" href={waLink(personDetail.whatsapp)} target="_blank" rel="noreferrer">WhatsApp</a>}
              {personDetail.linkedin && <a className="cbtn" href={personDetail.linkedin.startsWith("http") ? personDetail.linkedin : `https://${personDetail.linkedin}`} target="_blank" rel="noreferrer">LinkedIn</a>}
            </div>
            {personDetail.notes && <p style={{ marginTop: 12 }}>{personDetail.notes}</p>}
            <h3 style={{ marginTop: 20 }}>Requisitions at {personDetail.company}</h3>
            {personDetailReqs.length === 0 && <p className="meta">No requisitions linked to this person/company yet.</p>}
            {personDetailReqs.map((r) => (
              <div key={r._id} className="listrow" style={{ marginBottom: 8, cursor: "pointer" }} onClick={() => { setPersonDetail(null); openDetail(r); }}>
                <div><b>{r.company} — {r.role}</b><div className="meta">Step {reqFlow(r).current + 1} of 6 · {reqFlow(r).allDone ? "Done" : reqFlow(r).next.label}</div></div>
                <span className="pill">{r.status}</span>
              </div>
            ))}
            <h3 style={{ marginTop: 20 }}>Conversation history</h3>
            {personDetailTouch.length === 0 && <p className="meta">No conversations with this person yet. Log the first one below.</p>}
            <ul className="timeline">
              {personDetailTouch.map((t) => (
                <li key={t._id}>
                  <b>{t.type}</b> · {fmtDate(t.date)}
                  <span className={`pill ${t.replyStatus === "Replied" ? "low" : "high"}`}>{t.replyStatus || "Waiting for reply"}</span>
                  {t.notes && <div>{t.notes}</div>}
                  {t.outcome && <div style={{ fontSize: 13 }}>They said / promised: {t.outcome}</div>}
                  {t.nextStep && <div style={{ fontSize: 13, color: "var(--brand)", fontWeight: 600 }}>Next step: {t.nextStep}</div>}
                  <div style={{ color: "var(--muted)", fontSize: 13 }}>Next follow-up: {fmtDate(t.nextFollowUpDate)}</div>
                </li>
              ))}
            </ul>
            <button className="btn small" onClick={() => setTpForm({ type: "WhatsApp", date: new Date().toISOString().slice(0, 10), notes: "", outcome: "", nextStep: "", replyStatus: "Waiting for reply", nextFollowUpDate: "", personId: personDetail._id, requisitionId: personDetail.requisitionId || "" })}>+ Log a conversation</button>
            <div className="actions">
              <button className="btn secondary" onClick={() => setPersonForm(personDetail)}>Edit person</button>
              <button className="btn" onClick={() => setPersonDetail(null)}>Close</button>
            </div>
          </div>
        </div>
      )}

      {/* Company profile detail */}
      {companyDetail && (
        <div className="modal-back" onClick={() => setCompanyDetail(null)}>
          <div className="modal modalwide" onClick={(e) => e.stopPropagation()}>
            <h2>{companyDetail.company}</h2>
            <p style={{ color: "var(--muted)" }}>
              <span className={statusClass(companyDetail.partnerStatus === "Active Partner" ? "Active Partner" : "Dormant")}>{companyDetail.partnerStatus}</span>{" "}
              {companyDetail.requisitions} requisition(s) · {companyDetail.people} contact(s) · {companyDetail.placed} placed
              {companyDetail.latestActivity ? ` · Last activity ${fmtDate(companyDetail.latestActivity)}` : ""}
            </p>
            <h3>Requisitions</h3>
            {companyDetail.requisitionList.length === 0 && <p className="meta">No requisitions for this company yet.</p>}
            {companyDetail.requisitionList.map((r) => (
              <div key={r._id} className="listrow" style={{ marginBottom: 8, cursor: "pointer" }} onClick={() => { setCompanyDetail(null); openDetail(r); }}>
                <div><b>{r.role}</b><div className="meta">{r.source} · Step {reqFlow(r).current + 1} of 6 · {reqFlow(r).allDone ? "Done" : reqFlow(r).next.label}</div></div>
                <span className="pill">{r.status}</span>
              </div>
            ))}
            <h3 style={{ marginTop: 18 }}>Contacts</h3>
            {companyDetail.contacts.map((p) => (
              <div key={p._id} style={{ padding: "8px 0", borderBottom: "1px solid var(--line)" }}>
                <b>{p.name}</b> · {p.role || ""} · <span className={statusClass(p.connectionStatus)}>{p.connectionStatus}</span>
                {p.email && <> · <a href={`mailto:${p.email}`}>{p.email}</a></>}
                {p.whatsapp && <> · <a href={waLink(p.whatsapp)} target="_blank" rel="noreferrer">WhatsApp</a></>}
              </div>
            ))}
            <h3 style={{ marginTop: 18 }}>Placement history</h3>
            <p className="meta">{companyDetail.placed} candidate(s) placed at this company. Candidates sent as referrals count toward the Reports → Placements by company table.</p>
            <div className="actions">
              <button className="btn secondary" onClick={() => { setCompanyDetail(null); setPersonCompany(companyDetail.company); setNav("people"); scrollTo("people"); }}>View people</button>
              <button className="btn" onClick={() => setCompanyDetail(null)}>Close</button>
            </div>
          </div>
        </div>
      )}

      {/* CSV import */}
      {importOpen && (
        <div className="modal-back" onClick={() => setImportOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>Import from CSV</h2>
            <p className="meta">Upload a spreadsheet exported as CSV. Columns are matched by header name. Requisitions need <b>company</b> and <b>role</b>; people need <b>name</b> and <b>company</b>. At most 200 rows per import.</p>
            <label>What are you importing?</label>
            <select value={importKind} onChange={(e) => setImportKind(e.target.value as "requisitions" | "people")}>
              <option value="requisitions">Requisitions — company, role, source, skills, priority, status…</option>
              <option value="people">People — name, company, role, email, phone, whatsapp, linkedin, connectionStatus…</option>
            </select>
            <label>CSV file</label>
            <input type="file" accept=".csv,text/csv" onChange={(e) => { const f = e.target.files?.[0]; if (f) handleImportFile(f); }} />
            {importPreview.length > 0 && (
              <div style={{ marginTop: 12 }}>
                <p><b>{importPreview.length} row(s) ready to import.</b> First row: {Object.entries(importPreview[0]).slice(0, 4).map(([k, v]) => `${k}: ${v}`).join(" · ")}</p>
                <button className="btn" onClick={runImport}>Import {importPreview.length} row(s)</button>
              </div>
            )}
            {importResult && <p style={{ marginTop: 12 }}>{importResult}</p>}
            <div className="actions"><button className="btn secondary" onClick={() => setImportOpen(false)}>Close</button></div>
          </div>
        </div>
      )}
      </div>
      </div>
    </div>
  );
}
