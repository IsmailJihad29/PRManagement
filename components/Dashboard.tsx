"use client";

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import type { ActivityDTO, CandidateDTO, CompanyDTO, PersonDTO, RequisitionDTO, SessionUserDTO, StatsDTO, TaskDTO, TouchpointDTO } from "@/lib/types";
import {
  buildTextReport,
  companiesFromRecords,
  conversationsFromRecords,
  emptyTextReportDetails,
  followUpsFromRecords,
  hiresFromRecords,
  partnersFromBookedRecords,
  peopleFromRecords,
  referralsFromRecords,
  requisitionsFromRecords,
  stageItemsFromRecords,
  submissionsFromRecords,
  waitingForReplyFromRecords,
  type TextReportDetails,
  type TextReportPartner,
  type TextReportStageMoves,
} from "@/lib/reports/textReport";
import RequisitionDetailView from "./RequisitionDetailView";
import { Icon, initials } from "./icons";
import { BrandLockup } from "./Logo";

const STAGES = ["New", "Contacting", "Booked", "Shortlisting", "Referred", "Placed", "Closed"];
const SOURCES = ["Facebook", "WhatsApp", "Instagram", "LinkedIn", "Other"];
const CONN_STATUSES = ["To Find", "To Contact", "Connecting", "Connected", "Active Partner", "Dormant"];
const CAND_STATUSES = ["Shortlisted", "Sent as Referral", "Placed", "Rejected"];
const TOUCH_TYPES = ["Email", "WhatsApp", "Phone Call", "Meeting", "LinkedIn", "Visit", "Other"];
const REPLY_STATUSES = ["Waiting for reply", "Replied", "No reply yet"];

// ---- Reports (new /api/reports contract) ----
// Local shapes for the new /api/reports response. lib/types.ts still
// carries the OLD ReportDTO (a backend agent is replacing it in parallel),
// so the new shape lives here until then — do not import ReportDTO here.
// If a field is missing from the response, the view renders "—" or an
// empty state, never crashes (all KPI/cohort/record access is guarded).
type ReportTemplate = "daily" | "weekly" | "monthly" | "company" | "followup" | "custom";
type ReportPeriodKey = "today" | "yesterday" | "this-week" | "last-week" | "this-month" | "last-month" | "custom";
interface NewReportKpis {
  outreachAttempts?: number; meaningfulConversations?: number;
  uniquePeopleContacted?: number; uniqueCompaniesContacted?: number;
  requisitionsCollected?: number; stageMovements?: Record<string, number>;
  referralsSent?: number; shortlisted?: number; distinctCandidatesReferred?: number;
  distinctRequisitionsReferred?: number; interviews?: number; offers?: number;
  hires?: number; followUpsDue?: number; followUpsOverdue?: number;
  followUpsCompleted?: number; waitingForReply?: number;
}
interface NewReportCohort {
  cohortSize?: number | null; booked?: number | null; referred?: number | null;
  placed?: number | null; bookedPct?: number | null; referredPct?: number | null;
  placedPct?: number | null;
}
interface NewReportTrendPoint {
  date?: string; label?: string; outreachAttempts?: number;
  meaningfulConversations?: number; requisitionsCollected?: number; referralsSent?: number;
}
// Drill-down records carry _id plus human fields; exact field names may
// vary by metric, so columns read them defensively via recStr/recDate.
type ReportRecord = { _id?: string; [key: string]: unknown };
interface NewReportData {
  template?: string;
  period?: { key?: string; label?: string; from?: string; to?: string; timezone?: string };
  filters?: Record<string, unknown>;
  generatedAt?: string;
  kpis?: NewReportKpis;
  cohortConversion?: NewReportCohort | null;
  trend?: NewReportTrendPoint[];
  records?: ReportRecord[];
  totalRecords?: number;
  page?: number;
  limit?: number;
}
const REPORT_TEMPLATES: { id: ReportTemplate; label: string }[] = [
  { id: "daily", label: "Daily" },
  { id: "weekly", label: "Weekly" },
  { id: "monthly", label: "Monthly" },
  { id: "company", label: "Company Relationship" },
  { id: "followup", label: "Follow-up" },
  { id: "custom", label: "Custom" },
];
const TEMPLATE_PERIOD: Record<ReportTemplate, ReportPeriodKey> = {
  daily: "today", weekly: "this-week", monthly: "this-month",
  company: "this-month", followup: "this-week", custom: "custom",
};
const PERIOD_OPTIONS: { id: ReportPeriodKey; label: string }[] = [
  { id: "today", label: "Today" },
  { id: "yesterday", label: "Yesterday" },
  { id: "this-week", label: "This week" },
  { id: "last-week", label: "Last week" },
  { id: "this-month", label: "This month" },
  { id: "last-month", label: "Last month" },
  { id: "custom", label: "Custom" },
];
const RELATIONSHIP_STATUSES = ["New", "Active Partner", "Dormant", "Not a fit"];
// Stages that make a company a partner (with relationshipStatus "Active Partner").
const PARTNER_STAGES = ["Booked", "Shortlisting", "Referred", "Placed"];

// Read a human field off a drill-down record: first non-empty key wins;
// a linked object ({ name }) resolves to its name, an array to its length.
function recStr(r: ReportRecord, ...keys: string[]): string {
  for (const k of keys) {
    const v = r[k];
    if (v == null || v === "") continue;
    if (Array.isArray(v)) return String(v.length);
    if (typeof v === "object") {
      const o = v as Record<string, unknown>;
      const n = o.name ?? o.label ?? o.company ?? o.title;
      if (typeof n === "string" && n) return n;
      continue;
    }
    return String(v);
  }
  return "—";
}
function recDate(r: ReportRecord, ...keys: string[]): string {
  for (const k of keys) {
    const v = r[k];
    if (typeof v !== "string" || !v) continue;
    if (!isNaN(new Date(v).getTime())) return fmtDate(v);
  }
  return "—";
}
function numOr(v: unknown, fallback = 0): number {
  return typeof v === "number" && isFinite(v) ? v : fallback;
}
function pctOr(v: unknown): string {
  return typeof v === "number" && isFinite(v) ? `${v}%` : "—";
}

// Lightweight hand-drawn style SVG illustrations for Reports empty states.
// Stroke-only, periwinkle + lime on light — same palette as components/icons.tsx.
function ReportEmptyArt({ kind }: { kind: "conversations" | "records" | "filters" }) {
  const green = "#4A63D8";
  const soft = "#C3D2F7";
  if (kind === "conversations") {
    return (
      <svg width="180" height="110" viewBox="0 0 180 110" fill="none" stroke={green} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M16 24c-2 13 2 28 12 36 8 6 21 8 33 4 4-1 8-1 12 1l13 8-3-13c8-6 12-14 10-25-2-13-14-23-29-23S18 11 16 24z" stroke={soft} />
        <circle cx="40" cy="36" r="2.5" fill={green} stroke="none" />
        <circle cx="60" cy="36" r="2.5" fill={green} stroke="none" />
        <circle cx="80" cy="36" r="2.5" fill={green} stroke="none" />
        <path d="M94 64c-2 11 2 22 11 28 8 5 19 6 29 3l11 7-2-10c6-5 9-11 8-19-2-11-12-19-26-19s-29 3-31 10z" />
        <path d="M110 74h24M110 82h15" stroke={soft} />
      </svg>
    );
  }
  if (kind === "filters") {
    return (
      <svg width="180" height="110" viewBox="0 0 180 110" fill="none" stroke={green} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M22 18h96l-36 42v22l-24 12V60L22 18z" stroke={soft} />
        <path d="M40 18l24 28M86 30l-16 18" stroke={green} strokeWidth={1.5} />
        <circle cx="128" cy="72" r="20" />
        <path d="M143 87l14 14" />
        <path d="M120 72h16M128 64v16" stroke={soft} />
      </svg>
    );
  }
  return (
    <svg width="180" height="110" viewBox="0 0 180 110" fill="none" stroke={green} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="42" y="14" width="96" height="82" rx="8" stroke={soft} />
      <path d="M42 32h96M62 14v-4M118 14v-4" stroke={soft} />
      <path d="M58 48h20M58 60h32M58 72h26" stroke={soft} />
      <path d="M112 62l8 8 14-16" stroke={green} />
      <circle cx="146" cy="86" r="14" fill="#E7EDFE" />
      <path d="M140 86h12M146 80v12" stroke={green} />
    </svg>
  );
}

// Premium hero illustration for the Dashboard overview: two partner
// buildings joined by a link arc, a sprouting plant for growth, and a
// rising sun. Stroke-only, hand-drawn style, navy + periwinkle + lime on
// the light glass hero — same stroke style as ReportEmptyArt / icons.tsx.
// No emoji, no external images.
function OverviewHeroArt() {
  return (
    <svg width="300" height="162" viewBox="0 0 260 140" fill="none" stroke="#16213A" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="overview-art-svg">
      <circle cx="222" cy="26" r="14" stroke="#C6F135" />
      <path d="M222 6v6M222 40v6M202 26h6M236 26h6" stroke="#C6F135" strokeWidth={2} />
      <path d="M28 128V62l34-16 34 16v66" />
      <path d="M28 128h68" />
      <path d="M44 78h.01M62 78h.01M80 78h.01M44 96h.01M62 96h.01M80 96h.01" strokeWidth={3} />
      <path d="M164 128V44l34-18 34 18v84" />
      <path d="M164 128h68" />
      <path d="M180 62h.01M198 62h.01M216 62h.01M180 82h.01M198 82h.01M216 82h.01M180 102h.01M198 102h.01M216 102h.01" strokeWidth={3} />
      <path d="M96 84c14-12 34-12 48 0" stroke="#7C9CF5" />
      <path d="M132 66l8 8 14-16" stroke="#7C9CF5" strokeWidth={3} />
      <path d="M118 128c0-14 6-22 14-26 0 10-4 20-14 26z" stroke="#3F6212" />
      <path d="M118 128c0-10-5-16-12-19 1 8 4 15 12 19z" stroke="#3F6212" />
      <path d="M12 128h236" stroke="#3F6212" strokeWidth={2} />
    </svg>
  );
}

// Small live progress ring for an overview card: the % is a fraction of
// live data (never invented). Stroke-only, palette colours only.
function MiniRing({ pct, color, label }: { pct: number; color: string; label: string }) {
  const r = 15.5;
  const c = 2 * Math.PI * r;
  const p = Math.max(0, Math.min(100, Math.round(pct)));
  return (
    <svg width="40" height="40" viewBox="0 0 40 40" role="img" aria-label={label} className="miniring">
      <circle cx="20" cy="20" r={r} fill="none" stroke="rgba(22,33,58,.10)" strokeWidth={4} />
      <circle cx="20" cy="20" r={r} fill="none" stroke={color} strokeWidth={4} strokeLinecap="round" strokeDasharray={`${(p / 100) * c} ${c}`} transform="rotate(-90 20 20)" />
      <text x="20" y="24" textAnchor="middle" fontSize="10" fontWeight="800" fill="#16213A">{p}%</text>
    </svg>
  );
}

// Small spot illustrations for empty states and the needs-contact banner.
// Same hand-drawn stroke style as ReportEmptyArt / OverviewHeroArt:
// periwinkle #4A63D8 + soft #C3D2F7, lime #A8E10C accents only.
function SpotArt({ kind, width = 140, height = 96 }: { kind: "people" | "candidates" | "companies" | "requisitions" | "search" | "calendar"; width?: number; height?: number }) {
  const blue = "#4A63D8";
  const soft = "#C3D2F7";
  const lime = "#A8E10C";
  const limeDark = "#3F6212";
  const common = { fill: "none", stroke: blue, strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  return (
    <svg width={width} height={height} viewBox="0 0 140 96" {...common} aria-hidden="true">
      {kind === "people" && (<>
        <circle cx="48" cy="34" r="13" />
        <path d="M24 80c2-15 12-24 24-24s22 9 24 24" />
        <rect x="84" y="24" width="42" height="28" rx="9" stroke={soft} />
        <path d="M96 52l-4 11 13-11" stroke={soft} />
        <path d="M94 38h22" stroke={lime} strokeWidth={2.5} />
      </>)}
      {kind === "candidates" && (<>
        <circle cx="56" cy="36" r="14" />
        <path d="M30 82c2-16 13-26 26-26s24 10 26 26" />
        <circle cx="106" cy="30" r="17" fill="#F2FBE0" stroke={lime} />
        <path d="M98 30l6 6 12-12" stroke={limeDark} strokeWidth={2.5} />
      </>)}
      {kind === "companies" && (<>
        <path d="M28 84V32l26-13 26 13v52" />
        <path d="M28 84h52" />
        <path d="M42 46h.01M54 46h.01M66 46h.01M42 60h.01M54 60h.01M66 60h.01" strokeWidth={3} />
        <circle cx="106" cy="34" r="11" stroke={lime} />
        <path d="M114 42l12 12" stroke={lime} />
      </>)}
      {kind === "requisitions" && (<>
        <rect x="26" y="36" width="58" height="42" rx="9" />
        <path d="M48 36v-6a8 8 0 0 1 8-8h0a8 8 0 0 1 8 8v6" />
        <path d="M26 54h58" />
        <circle cx="106" cy="68" r="15" fill="#F2FBE0" stroke={lime} />
        <path d="M106 61v14M99 68h14" stroke={limeDark} strokeWidth={2.5} />
      </>)}
      {kind === "search" && (<>
        <circle cx="58" cy="44" r="24" />
        <path d="M76 62l18 18" />
        <path d="M48 44h20M58 34v20" stroke={soft} strokeWidth={2.5} />
        <path d="M104 26h16M104 36h10" stroke={lime} strokeWidth={2.5} />
      </>)}
      {kind === "calendar" && (<>
        <rect x="28" y="26" width="66" height="56" rx="9" />
        <path d="M28 42h66" />
        <path d="M44 26v-8M78 26v-8" />
        <path d="M48 60l7 7 13-13" stroke={lime} strokeWidth={2.5} />
      </>)}
    </svg>
  );
}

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
  Referred: "Mark it Placed once the hire is confirmed",
  Placed: "Close it — the hire is confirmed",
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
function connPillClass(s: string) {
  return "pill conn " + s.toLowerCase().replace(/[^a-z]+/g, "-");
}
function candPillClass(s: string) {
  return "pill cand " + s.toLowerCase().replace(/[^a-z]+/g, "-");
}
// Stage category pill: New periwinkle, Contacting amber, Booked/Shortlisting/
// Referred lime-dark, Closed gray.
function stagePillClass(s: string) {
  const m: Record<string, string> = { New: "stage-new", Contacting: "stage-contacting", Booked: "stage-booked", Shortlisting: "stage-shortlisting", Referred: "stage-referred", Placed: "stage-referred", Closed: "stage-closed" };
  return "pill status " + (m[s] || "");
}
function stageColor(s: string) {
  // Pipeline track segments, like the screenshot's timeline bars:
  // periwinkle blue and lime alternate, Placed is dark navy, Closed gray.
  const m: Record<string, string> = { New: "#7C9CF5", Contacting: "#C6F135", Booked: "#7C9CF5", Shortlisting: "#C6F135", Referred: "#7C9CF5", Placed: "#16213A", Closed: "#6B7280" };
  return m[s] || "#6B7280";
}
// Pipeline journey node: one icon per stage, and the icon colour that
// reads on that stage's segment colour (lime bg → navy icon, navy bg → lime icon).
function stageIcon(s: string): "plus" | "chat" | "check" | "search" | "arrow" | "star" | "flag" {
  const m: Record<string, "plus" | "chat" | "check" | "search" | "arrow" | "star"> = { New: "plus", Contacting: "chat", Booked: "check", Shortlisting: "search", Referred: "arrow", Placed: "star" };
  return m[s] || "flag";
}
function stageIconColor(s: string) {
  const m: Record<string, string> = { New: "#fff", Contacting: "#16213A", Booked: "#fff", Shortlisting: "#16213A", Referred: "#fff", Placed: "#C6F135", Closed: "#fff" };
  return m[s] || "#fff";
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
  // Session expired or signed out: send the user to the sign-in page.
  if (r.status === 401 && typeof window !== "undefined") {
    window.location.href = "/login";
    throw new Error("Please sign in to continue.");
  }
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
  // Signed-in user (from /api/auth/me). Admins see archive/delete,
  // import, export and user management; Members do not.
  const [me, setMe] = useState<SessionUserDTO | null>(null);
  // Whether auth is enforced (from /api/auth/me). PAUSED (2026-12-08,
  // user request): auth is off — /me returns a synthetic Admin, so the
  // isAdmin gates below still pass (archive/delete/import/export stay
  // available, like the old no-auth live version), but the sign-in
  // line and the Users section are hidden. Default true until /me
  // answers, so the enabled behaviour is the safe fallback.
  const [authEnabled, setAuthEnabled] = useState(true);
  const [users, setUsers] = useState<(SessionUserDTO & { isActive: boolean; createdAt: string; lastLoginAt?: string })[]>([]);
  const [userForm, setUserForm] = useState<{ name: string; email: string; password: string; role: string } | null>(null);
  // Shown inside the open form modal when a save fails (Phase 1: form
  // saves used to fail silently with the modal just staying open).
  const [formError, setFormError] = useState("");
  const isAdmin = me?.role === "Admin";
  const [stats, setStats] = useState<StatsDTO | null>(null);
  const [reqs, setReqs] = useState<RequisitionDTO[]>([]);
  const [people, setPeople] = useState<PersonDTO[]>([]);
  const [candidates, setCandidates] = useState<CandidateDTO[]>([]);
  const [due, setDue] = useState<TouchpointDTO[]>([]);
  const [allTouch, setAllTouch] = useState<TouchpointDTO[]>([]);
  const [tasks, setTasks] = useState<TaskDTO[]>([]);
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
  // PAUSED (2026-12-08, user request): the Today view is hidden from the UI
  // for now. Its code (the `today` memo + the nav === "today" section) is
  // kept intact. Restore: re-add the "today" entry to the sidebar nav list,
  // remove the TODAY_PAUSED gate on the view, and remove this redirect.
  // (The Reports "Today" period is a separate feature and stays.)
  const TODAY_PAUSED = true;
  const [nav, setNavState] = useState("dashboard");
  // Any attempt to navigate to "today" falls back to the Dashboard view.
  const setNav = (v: string) => setNavState(TODAY_PAUSED && v === "today" ? "dashboard" : v);
  const [viewMode, setViewMode] = useState<"table" | "pipeline" | "list">("table");
  const [stageFilter, setStageFilter] = useState<string>("New");
  const [companySearch, setCompanySearch] = useState("");
  // ---- Reports view state (new /api/reports contract) ----
  const [reportTemplate, setReportTemplate] = useState<ReportTemplate>("daily");
  const [reportPeriod, setReportPeriod] = useState<ReportPeriodKey>("today");
  const [reportFrom, setReportFrom] = useState("");
  const [reportTo, setReportTo] = useState("");
  const [fCompany, setFCompany] = useState("");
  const [fPerson, setFPerson] = useState("");
  const [fSource, setFSource] = useState("");
  const [fChannel, setFChannel] = useState("");
  const [fStage, setFStage] = useState("");
  const [fOutcome, setFOutcome] = useState("");
  const [fReply, setFReply] = useState("");
  const [fPriority, setFPriority] = useState("");
  const [reportDrill, setReportDrill] = useState("");
  const [reportPage, setReportPage] = useState(1);
  const [newReport, setNewReport] = useState<NewReportData | null>(null);
  const [reportLoading, setReportLoading] = useState(false);
  const [reportError, setReportError] = useState("");
  // ---- Text report: name lists behind the KPIs, fetched from the
  // existing drill-down endpoints (same period + filters as the visible
  // report, never the drill-down or page). Each half is keyed so stale
  // data from another period can never leak into the text.
  const [textBase, setTextBase] = useState<{ key: string; details: TextReportDetails } | null>(null);
  const [textStages, setTextStages] = useState<{ key: string; stagesKey: string; moves: TextReportStageMoves[]; partners: TextReportPartner[] } | null>(null);
  const [textCopied, setTextCopied] = useState(false);
  // ---- Companies: Partnered filter + relationship status editing ----
  const [partneredOnly, setPartneredOnly] = useState(false);
  const [relStatus, setRelStatus] = useState("New");
  const [relSaving, setRelSaving] = useState(false);
  const [relError, setRelError] = useState("");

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

  // Single-modal policy: only ONE modal is ever open at a time. When a
  // form opens from inside a detail modal, the detail it came from is
  // remembered here so the form can return to it on save/cancel instead
  // of stacking a second modal (and a second backdrop) on top of it.
  type ReturnTarget = { kind: "detail"; req: RequisitionDTO } | { kind: "person"; person: PersonDTO };
  const [returnTo, setReturnTo] = useState<ReturnTarget | null>(null);

  // Close every modal. Every opener below goes through this first, so two
  // modals — and two backdrops — can never be on screen at the same time.
  const closeAllModals = useCallback(() => {
    setReqForm(null);
    setPersonForm(null);
    setCandForm(null);
    setTpForm(null);
    setDetail(null);
    setPersonDetail(null);
    setCompanyDetail(null);
    setImportOpen(false);
    setUserForm(null);
    setFormError("");
  }, []);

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
      // Who is signed in? (401 here redirects to /login via api().)
      // While auth is paused, /me returns a synthetic Admin plus
      // authEnabled:false — the users-list fetch then 403s, which
      // safeApi swallows quietly (users stays empty).
      const meRes = await api<{ user?: SessionUserDTO; authEnabled?: boolean }>("/api/auth/me");
      if (typeof meRes.authEnabled === "boolean") setAuthEnabled(meRes.authEnabled);
      if (meRes.user) {
        setMe(meRes.user);
        if (meRes.user.role === "Admin") {
          const u = await safeApi<{ items: (SessionUserDTO & { isActive: boolean; createdAt: string; lastLoginAt?: string })[] }>("/api/auth/users");
          if (u) setUsers(u.items || []);
        }
      }
      const [r, p, c, d, all, tk, co, ac] = await Promise.all([
        safeApi<{ items: RequisitionDTO[] }>("/api/requisitions"),
        safeApi<{ items: PersonDTO[] }>("/api/people"),
        safeApi<{ items: CandidateDTO[] }>("/api/candidates"),
        safeApi<{ items: TouchpointDTO[] }>("/api/touchpoints?due=true"),
        safeApi<{ items: TouchpointDTO[] }>("/api/touchpoints"),
        safeApi<{ items: TaskDTO[] }>("/api/tasks"),
        safeApi<{ items: CompanyDTO[] }>("/api/companies"),
        safeApi<{ items: ActivityDTO[] }>("/api/activity"),
      ]);
      if (r) setReqs(r.items || []);
      if (p) setPeople(p.items || []);
      if (c) setCandidates(c.items || []);
      if (d) setDue(d.items || []);
      if (all) setAllTouch(all.items || []);
      if (tk) setTasks(tk.items || []);
      if (co) setCompanies(co.items || []);
      if (ac) setActivity(ac.items || []);
      setLoading(false);
    } catch (e) {
      setError(String(e));
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // Partnered toggle: ask the server for ?partnered=true when the toggle
  // is on in the Companies view. The client-side isPartnered filter stays
  // the source of truth for display, so the toggle still works if the
  // backend ignores the param — and the full list is restored when
  // leaving the Companies view, so other views (e.g. the Reports company
  // filter) still see every company.
  useEffect(() => {
    if (configured !== true) return;
    const wantPartnered = nav === "companies" && partneredOnly;
    if (!wantPartnered && nav !== "companies" && !partneredOnly) return;
    let cancelled = false;
    safeApi<{ items: CompanyDTO[] }>(wantPartnered ? "/api/companies?partnered=true" : "/api/companies").then((res) => {
      if (res && !cancelled) setCompanies(res.items || []);
    });
    return () => { cancelled = true; };
  }, [partneredOnly, configured, nav]);

  // Keep the company-detail relationship select in sync with the open company.
  useEffect(() => {
    setRelStatus(companyDetail?.relationshipStatus || "New");
    setRelError("");
    setRelSaving(false);
  }, [companyDetail]);

  const openDetail = useCallback(async (req: RequisitionDTO) => {
    closeAllModals();
    setReturnTo(null);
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
  }, [closeAllModals]);

  const openPersonDetail = useCallback(async (p: PersonDTO) => {
    closeAllModals();
    setReturnTo(null);
    setPersonDetail(p);
    try {
      const j = await api<{ touchpoints: TouchpointDTO[]; requisitions: RequisitionDTO[]; companyRequisitions: RequisitionDTO[] }>(`/api/people/${p._id}`);
      setPersonDetailTouch(j.touchpoints || []);
      setPersonDetailReqs([...(j.requisitions || []), ...(j.companyRequisitions || [])].filter((r, i, a) => a.findIndex((x) => x._id === r._id) === i));
    } catch { /* person card still shows */ }
  }, [closeAllModals]);

  // Snapshot the detail modal currently open (if any) as the place to
  // return to, then close it. A form opened from inside a detail view
  // therefore REPLACES that view instead of stacking on top of it.
  function captureReturnTo() {
    if (detail) setReturnTo({ kind: "detail", req: detail });
    else if (personDetail) setReturnTo({ kind: "person", person: personDetail });
    else setReturnTo(null);
  }
  // Form openers — every one closes any open modal first (single modal).
  function openReqForm(v: Partial<RequisitionDTO> & { skillsText?: string; tagsText?: string }) {
    captureReturnTo(); closeAllModals(); setReqForm(v);
  }
  function openPersonForm(v: Partial<PersonDTO>) {
    captureReturnTo(); closeAllModals(); setPersonForm(v);
  }
  function openCandForm(v: Partial<CandidateDTO> & { skillsText?: string }) {
    captureReturnTo(); closeAllModals(); setCandForm(v);
  }
  function openTpForm(v: TpForm) {
    captureReturnTo(); closeAllModals(); setTpForm(v);
  }
  function openCompanyDetail(c: CompanyDTO) {
    closeAllModals(); setReturnTo(null); setCompanyDetail(c);
  }
  // Admin-only relationship status edit in the company detail modal.
  // PUT accepts { relationshipStatus } (companyUpdateSchema, partial).
  async function saveRelationship(status: string) {
    if (!companyDetail?._id) return;
    const prev = companyDetail.relationshipStatus || "New";
    setRelStatus(status);
    setRelSaving(true);
    setRelError("");
    try {
      await api(`/api/companies/${companyDetail._id}`, { method: "PUT", body: JSON.stringify({ relationshipStatus: status }) });
      setCompanyDetail({ ...companyDetail, relationshipStatus: status });
      load();
    } catch (err) {
      setRelError(err instanceof Error ? err.message : "Could not save the relationship status.");
      setRelStatus(prev);
    } finally {
      setRelSaving(false);
    }
  }
  function openImport() {
    closeAllModals(); setReturnTo(null); setImportOpen(true); setImportPreview([]); setImportResult("");
  }
  // Close the open form modal and go back to the detail view it came
  // from (if any). Used by every form's backdrop click, Cancel and Escape.
  const closeTopModal = useCallback(() => {
    closeAllModals();
    if (returnTo) {
      const rt = returnTo;
      setReturnTo(null);
      if (rt.kind === "detail") openDetail(rt.req);
      else openPersonDetail(rt.person);
    }
  }, [returnTo, closeAllModals, openDetail, openPersonDetail]);
  // After a form saves, return to the detail view it came from (if any),
  // reloaded with fresh data so the new person/candidate/note shows up.
  // mergedReq lets an edited requisition return with its new values.
  function returnAfterSave(mergedReq?: RequisitionDTO) {
    if (!returnTo) return;
    const rt = returnTo;
    setReturnTo(null);
    if (rt.kind === "detail") openDetail(mergedReq ? { ...rt.req, ...mergedReq } : rt.req);
    else openPersonDetail(rt.person);
  }

  // One modal at a time: Escape closes the open modal (returning to the
  // detail it came from, if any), and the page behind a modal can't scroll.
  // The scroll lock is always released when the last modal closes.
  const anyModalOpen = !!(reqForm || personForm || candForm || tpForm || detail || personDetail || companyDetail || importOpen || userForm);
  useEffect(() => {
    if (!anyModalOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") closeTopModal(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [anyModalOpen, closeTopModal]);
  useEffect(() => {
    if (!anyModalOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, [anyModalOpen]);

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
    if (f.next.act === "person") openPersonForm({ company: req.company, requisitionId: req._id, connectionStatus: "To Contact" });
    else if (f.next.act === "touch") openTpForm({ type: "WhatsApp", date: new Date().toISOString().slice(0, 10), notes: "", outcome: "", nextStep: "", replyStatus: "Waiting for reply", nextFollowUpDate: "", personId: f.contacts[0]?._id || "", requisitionId: req._id });
    else if (f.next.act === "candidate") openCandForm({ status: "Shortlisted", requisitionId: req._id });
    else if (f.next.act === "refer") sendReferral(req);
  }

  async function sendReferral(req: RequisitionDTO) {
    const cand = candidates.find((c) => c.requisitionId === req._id && c.status === "Shortlisted")
      || candidates.find((c) => c.requisitionId === req._id);
    if (!cand) { openCandForm({ status: "Shortlisted", requisitionId: req._id }); return; }
    try {
      await api(`/api/candidates/${cand._id}`, { method: "PUT", body: JSON.stringify({ status: "Sent as Referral" }) });
      await moveStage(req, "Referred");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send the referral.");
    }
  }

  async function moveStage(req: RequisitionDTO, status: string) {
    // Closing a requisition requires a reason (Phase 1 rule) — ask for it
    // here so the "Move to next stage" button keeps working at the last step.
    let closeReason: string | undefined;
    if (status === "Closed") {
      const reason = window.prompt("Why is this requisition closing? (e.g. role filled elsewhere, hiring frozen)");
      if (!reason || !reason.trim()) return;
      closeReason = reason.trim();
    }
    try {
      await api(`/api/requisitions/${req._id}`, { method: "PUT", body: JSON.stringify({ status, ...(closeReason ? { closeReason } : {}) }) });
      load(); if (detail?._id === req._id) openDetail({ ...req, status });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not move the requisition.");
    }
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

  // Partnered = relationshipStatus "Active Partner" OR at least one
  // requisition in Booked / Shortlisting / Referred / Placed.
  const isPartnered = useCallback((c: CompanyDTO) => {
    // The API now sends a computed `partnered` flag; fall back to the
    // same rule client-side if it is missing.
    if (typeof c.partnered === "boolean") return c.partnered;
    if ((c.relationshipStatus || "") === "Active Partner") return true;
    return (c.requisitionList || []).some((r) => PARTNER_STAGES.includes(r.status));
  }, []);
  const partneredCount = useMemo(() => companies.filter(isPartnered).length, [companies, isPartnered]);
  const filteredCompanies = useMemo(() => companies.filter((c) => {
    if (partneredOnly && !isPartnered(c)) return false;
    if (companySearch && !c.company.toLowerCase().includes(companySearch.toLowerCase())) return false;
    return true;
  }), [companies, companySearch, partneredOnly, isPartnered]);

  const companiesList = useMemo(() => [...new Set(people.map((p) => p.company))].sort(), [people]);
  const reqById = useMemo(() => Object.fromEntries(reqs.map((r) => [r._id, r])), [reqs]);
  const personById = useMemo(() => Object.fromEntries(people.map((p) => [p._id, p])), [people]);
  const toEstablish = useMemo(() => people.filter((p) => ["To Find", "To Contact", "Connecting"].includes(p.connectionStatus)), [people]);

  const companyById = useMemo(() => Object.fromEntries(companies.filter((c) => c._id).map((c) => [c._id as string, c])), [companies]);
  // Company card extras — from the new /api/companies fields when present
  // (lastTouchAt / referrals / openRequisitions), otherwise computed from
  // the already-loaded lists so the cards never show "—" for data we have.
  function companyLastTouch(c: CompanyDTO): string {
    return c.lastTouchAt || c.latestActivity || "";
  }
  function companyOpenReqs(c: CompanyDTO): number {
    if (typeof c.openRequisitions === "number") return c.openRequisitions;
    // Backend definition: requisitions in New / Contacting / Booked / Shortlisting.
    return (c.requisitionList || []).filter((r) => ["New", "Contacting", "Booked", "Shortlisting"].includes(r.status)).length;
  }
  function companyReferrals(c: CompanyDTO): number {
    if (typeof c.referrals === "number") return c.referrals;
    const ids = new Set((c.requisitionList || []).map((r) => r._id));
    return candidates.filter((cand) => cand.requisitionId && ids.has(cand.requisitionId) && ["Sent as Referral", "Placed"].includes(cand.status)).length;
  }

  // ---- Reports: query, fetch, export, drill-down ----
  const reportParams = useCallback((opts: { withDrill: boolean; pageNum: number }) => {
    const p = new URLSearchParams();
    p.set("template", reportTemplate);
    p.set("period", reportPeriod);
    if (reportPeriod === "custom") {
      if (reportFrom) p.set("from", reportFrom);
      if (reportTo) p.set("to", reportTo);
    }
    if (fCompany) p.set("company", fCompany);
    if (fPerson) p.set("person", fPerson);
    if (fSource) p.set("source", fSource);
    if (fChannel) p.set("channel", fChannel);
    if (fStage) p.set("stage", fStage);
    if (fOutcome) p.set("outcome", fOutcome);
    if (fReply) p.set("replyStatus", fReply);
    if (fPriority) p.set("priority", fPriority);
    if (opts.withDrill && reportDrill) p.set("drilldown", reportDrill);
    p.set("page", String(opts.pageNum));
    p.set("limit", "20");
    return p;
  }, [reportTemplate, reportPeriod, reportFrom, reportTo, fCompany, fPerson, fSource, fChannel, fStage, fOutcome, fReply, fPriority, reportDrill]);

  // Refetch whenever the report, period, any filter, the drill-down or
  // the page changes. api() redirects to /login on 401, as elsewhere.
  useEffect(() => {
    if (nav !== "reports" || configured !== true) return;
    let cancelled = false;
    setReportLoading(true);
    setReportError("");
    api<{ configured?: boolean; report?: NewReportData }>(`/api/reports?${reportParams({ withDrill: true, pageNum: reportPage }).toString()}`)
      .then((j) => { if (!cancelled) setNewReport(j.report || null); })
      .catch((e) => { if (!cancelled) { setReportError(e instanceof Error ? e.message : "Could not load the report."); setNewReport(null); } })
      .finally(() => { if (!cancelled) setReportLoading(false); });
    return () => { cancelled = true; };
  }, [nav, configured, reportParams, reportPage]);

  // ---- Text report: same template + period + filters as the visible
  // report, but never the drill-down or the page — the text covers the
  // whole report. The key string is what the detail effects depend on,
  // so changing the on-screen drill-down or page does not refetch.
  const textParamsString = useMemo(() => {
    const p = reportParams({ withDrill: false, pageNum: 1 });
    p.delete("page");
    p.delete("limit");
    return p.toString();
  }, [reportParams]);
  // Stages with movements in the loaded report (comma-joined, sorted, so
  // the string is stable while the report itself is unchanged).
  const stageMoveKeys = useMemo(() => {
    const moves = newReport?.kpis?.stageMovements || {};
    return Object.keys(moves).filter((s) => numOr(moves[s]) > 0).sort().join(",");
  }, [newReport]);

  // Text report details, round 1: the name lists behind the KPIs, one
  // fetch per existing drill-down endpoint (limit 200 — the lists are
  // small, and the builder says so honestly when a list is truncated).
  // The no-drilldown fetch returns the period's touchpoints, from which
  // the waiting-for-reply lines are read.
  useEffect(() => {
    if (nav !== "reports" || configured !== true) return;
    let cancelled = false;
    const key = textParamsString;
    const base = new URLSearchParams(textParamsString);
    const fetchKey = async (drilldown: string) => {
      const p = new URLSearchParams(base);
      p.set("drilldown", drilldown);
      p.set("limit", "200");
      const j = await api<{ report?: { records?: ReportRecord[] } }>(`/api/reports?${p.toString()}`);
      return j.report?.records || [];
    };
    const fetchTouchpoints = async () => {
      const p = new URLSearchParams(base);
      p.set("limit", "200");
      const j = await api<{ report?: { records?: ReportRecord[] } }>(`/api/reports?${p.toString()}`);
      return j.report?.records || [];
    };
    (async () => {
      try {
        const [companyRecs, peopleRecs, convRecs, reqRecs, shortRecs, refRecs, hireRecs, dueRecs, overRecs, tpRecs] = await Promise.all([
          fetchKey("uniqueCompaniesContacted"),
          fetchKey("uniquePeopleContacted"),
          fetchKey("meaningfulConversations"),
          fetchKey("requisitionsCollected"),
          fetchKey("shortlisted"),
          fetchKey("referralsSent"),
          fetchKey("hires"),
          fetchKey("followUpsDue"),
          fetchKey("followUpsOverdue"),
          fetchTouchpoints(),
        ]);
        if (cancelled) return;
        setTextBase({
          key,
          details: {
            companiesContacted: companiesFromRecords(companyRecs),
            peopleContacted: peopleFromRecords(peopleRecs),
            conversations: conversationsFromRecords(convRecs),
            requisitionsCollected: requisitionsFromRecords(reqRecs),
            stageMovements: [],
            newPartners: [],
            shortlisted: submissionsFromRecords(shortRecs),
            referrals: referralsFromRecords(refRecs),
            hires: hiresFromRecords(hireRecs),
            followUpsDue: followUpsFromRecords(dueRecs),
            followUpsOverdue: followUpsFromRecords(overRecs),
            waitingForReply: waitingForReplyFromRecords(tpRecs),
          },
        });
      } catch {
        // Names failed to load — keep the counts honest instead of
        // leaving the text blank: the builder notes unlisted names.
        if (!cancelled) setTextBase({ key, details: emptyTextReportDetails() });
      }
    })();
    return () => { cancelled = true; };
  }, [nav, configured, textParamsString]);

  // Text report details, round 2: stage movements need one drill-down
  // per stage, and the stages only exist once the report has loaded.
  useEffect(() => {
    if (nav !== "reports" || configured !== true) return;
    const key = textParamsString;
    if (!stageMoveKeys) return;
    let cancelled = false;
    const stages = stageMoveKeys.split(",");
    (async () => {
      try {
        const moves = await Promise.all(stages.map(async (stage) => {
          const p = new URLSearchParams(textParamsString);
          p.set("drilldown", `stageMovements:${stage}`);
          p.set("limit", "200");
          const j = await api<{ report?: { records?: ReportRecord[] } }>(`/api/reports?${p.toString()}`);
          const records = j.report?.records || [];
          return { stage, items: stageItemsFromRecords(records), records };
        }));
        if (!cancelled) setTextStages({
          key,
          stagesKey: stageMoveKeys,
          moves: moves.map(({ stage, items }) => ({ stage, items })),
          // New partners: the companies behind the Booked movements.
          partners: partnersFromBookedRecords(moves.find((m) => m.stage === "Booked")?.records ?? []),
        });
      } catch {
        if (!cancelled) setTextStages({ key, stagesKey: stageMoveKeys, moves: stages.map((stage) => ({ stage, items: [] })), partners: [] });
      }
    })();
    return () => { cancelled = true; };
  }, [nav, configured, textParamsString, stageMoveKeys]);

  // The text itself: derived from the loaded report + the fetched name
  // lists, so it always reflects the visible report. It is only ready
  // once the details for the current period/filters have arrived.
  const textDetailsReady =
    textBase?.key === textParamsString &&
    (stageMoveKeys === "" || (textStages?.key === textParamsString && textStages?.stagesKey === stageMoveKeys));
  const textReport = useMemo(() => {
    if (!newReport || !textDetailsReady || !textBase) return "";
    return buildTextReport(newReport, {
      ...textBase.details,
      stageMovements: textStages?.key === textParamsString ? textStages.moves : [],
      newPartners: textStages?.key === textParamsString ? textStages.partners : [],
    });
  }, [newReport, textDetailsReady, textBase, textStages, textParamsString]);
  useEffect(() => { setTextCopied(false); }, [textReport]);
  useEffect(() => {
    if (!textCopied) return;
    const t = setTimeout(() => setTextCopied(false), 2000);
    return () => clearTimeout(t);
  }, [textCopied]);
  async function copyTextReport() {
    if (!textReport) return;
    try {
      await navigator.clipboard.writeText(textReport);
      setTextCopied(true);
    } catch {
      // Fallback for older browsers / non-secure contexts.
      const ta = document.createElement("textarea");
      ta.value = textReport;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand("copy");
        setTextCopied(true);
      } catch {
        // Copy stays unconfirmed; the text remains visible to copy by hand.
      }
      document.body.removeChild(ta);
    }
  }

  // Export keeps template + period + filters, but never the drill-down
  // or the page — an export is the whole report, not one page of records.
  function exportUrl(format: "xlsx" | "csv") {
    const p = reportParams({ withDrill: false, pageNum: 1 });
    p.delete("page");
    p.delete("limit");
    p.set("format", format);
    return `/api/reports?${p.toString()}`;
  }
  function changeTemplate(t: ReportTemplate) {
    setReportTemplate(t);
    setReportPeriod(TEMPLATE_PERIOD[t]);
    setReportDrill("");
    setReportPage(1);
  }
  function changePeriod(k: ReportPeriodKey) {
    setReportPeriod(k);
    setReportPage(1);
  }
  function clearReportFilters() {
    setFCompany(""); setFPerson(""); setFSource(""); setFChannel("");
    setFStage(""); setFOutcome(""); setFReply(""); setFPriority("");
    setReportDrill(""); setReportPage(1);
  }
  const reportChips: { key: string; label: string; clear: () => void }[] = [
    ...(fCompany ? [{ key: "company", label: `Company: ${companyById[fCompany]?.company || fCompany}`, clear: () => { setFCompany(""); setReportPage(1); } }] : []),
    ...(fPerson ? [{ key: "person", label: `Person: ${personById[fPerson]?.name || fPerson}`, clear: () => { setFPerson(""); setReportPage(1); } }] : []),
    ...(fSource ? [{ key: "source", label: `Source: ${fSource}`, clear: () => { setFSource(""); setReportPage(1); } }] : []),
    ...(fChannel ? [{ key: "channel", label: `Channel: ${fChannel}`, clear: () => { setFChannel(""); setReportPage(1); } }] : []),
    ...(fStage ? [{ key: "stage", label: `Stage: ${fStage}`, clear: () => { setFStage(""); setReportPage(1); } }] : []),
    ...(fOutcome ? [{ key: "outcome", label: `Outcome: ${fOutcome}`, clear: () => { setFOutcome(""); setReportPage(1); } }] : []),
    ...(fReply ? [{ key: "reply", label: `Reply: ${fReply}`, clear: () => { setFReply(""); setReportPage(1); } }] : []),
    ...(fPriority ? [{ key: "priority", label: `Priority: ${fPriority}`, clear: () => { setFPriority(""); setReportPage(1); } }] : []),
  ];
  const hasReportFilters = reportChips.length > 0;
  const outcomeOptions = useMemo(() => [...new Set(allTouch.map((t) => t.outcome || "").filter(Boolean))].sort(), [allTouch]);

  // ---- Reports: KPI cards, records columns, cohort, trend ----
  const kpis = newReport?.kpis;
  const stageMoves = kpis?.stageMovements || {};
  const kpiDefs: { key: string; label: string; value: number }[] = [
    { key: "meaningfulConversations", label: "People talked to", value: numOr(kpis?.meaningfulConversations) },
    { key: "outreachAttempts", label: "Outreach attempts", value: numOr(kpis?.outreachAttempts) },
    { key: "uniquePeopleContacted", label: "Unique people", value: numOr(kpis?.uniquePeopleContacted) },
    { key: "uniqueCompaniesContacted", label: "Unique companies", value: numOr(kpis?.uniqueCompaniesContacted) },
    { key: "requisitionsCollected", label: "Requisitions collected", value: numOr(kpis?.requisitionsCollected) },
    { key: "stageMovements:Booked", label: "Booked", value: numOr(stageMoves.Booked) },
    { key: "referralsSent", label: "Referrals sent", value: numOr(kpis?.referralsSent) },
    { key: "shortlisted", label: "Shortlisted", value: numOr(kpis?.shortlisted) },
    { key: "interviews", label: "Interviews", value: numOr(kpis?.interviews) },
    { key: "offers", label: "Offers", value: numOr(kpis?.offers) },
    { key: "hires", label: "Hires", value: numOr(kpis?.hires) },
    { key: "followUpsDue", label: "Follow-ups due", value: numOr(kpis?.followUpsDue) },
    { key: "followUpsOverdue", label: "Overdue", value: numOr(kpis?.followUpsOverdue) },
    { key: "followUpsCompleted", label: "Completed", value: numOr(kpis?.followUpsCompleted) },
  ];
  const drillLabel = reportDrill
    ? (kpiDefs.find((k) => k.key === reportDrill)?.label || (reportDrill.startsWith("stageMovements:") ? `Stage: ${reportDrill.split(":")[1]}` : reportDrill))
    : "";
  function recPersonName(r: ReportRecord): string {
    const direct = recStr(r, "personName", "person", "contactName", "contactPerson");
    if (direct !== "—") return direct;
    const pid = typeof r.personId === "string" ? r.personId : "";
    return (pid && personById[pid]?.name) || "—";
  }
  function recCompanyName(r: ReportRecord): string {
    const direct = recStr(r, "companyName", "company", "companyLabel");
    if (direct !== "—") return direct;
    const cid = typeof r.companyId === "string" ? r.companyId : "";
    return (cid && companyById[cid]?.company) || "—";
  }
  function recCandidateName(r: ReportRecord): string {
    const direct = recStr(r, "candidateName", "candidate", "candidateLabel");
    if (direct !== "—") return direct;
    const cid = typeof r.candidateId === "string" ? r.candidateId : "";
    const cand = cid ? candidates.find((c) => c._id === cid) : undefined;
    return cand?.name || "—";
  }
  type RecCol = { label: string; get: (r: ReportRecord) => string };
  function recordColumnsFor(key: string): RecCol[] {
    const touchCols: RecCol[] = [
      { label: "Date", get: (r) => recDate(r, "date", "occurredAt", "createdAt") },
      { label: "Type", get: (r) => recStr(r, "type", "channel") },
      { label: "Person", get: (r) => recPersonName(r) },
      { label: "Company", get: (r) => recCompanyName(r) },
      { label: "Outcome", get: (r) => recStr(r, "outcome") },
      { label: "Reply status", get: (r) => recStr(r, "replyStatus") },
      { label: "Notes", get: (r) => recStr(r, "notes", "summary", "details") },
    ];
    const reqCols: RecCol[] = [
      { label: "Company", get: (r) => recCompanyName(r) },
      { label: "Role", get: (r) => recStr(r, "role", "title") },
      { label: "Source", get: (r) => recStr(r, "source") },
      { label: "Stage", get: (r) => recStr(r, "status", "stage") },
      { label: "Received", get: (r) => recDate(r, "receivedDate", "collectedAt", "createdAt") },
      { label: "Priority", get: (r) => recStr(r, "priority") },
    ];
    const referralCols: RecCol[] = [
      { label: "Candidate", get: (r) => recCandidateName(r) },
      { label: "Company", get: (r) => recCompanyName(r) },
      { label: "Role", get: (r) => recStr(r, "role", "title") },
      { label: "Status", get: (r) => recStr(r, "status", "submissionStatus") },
      { label: "Date", get: (r) => recDate(r, "referredAt", "date", "createdAt") },
    ];
    if (key === "uniquePeopleContacted") return [
      { label: "Name", get: (r) => recStr(r, "name", "personName", "person") },
      { label: "Company", get: (r) => recCompanyName(r) },
      { label: "Role", get: (r) => recStr(r, "role") },
      { label: "Status", get: (r) => recStr(r, "connectionStatus", "status") },
      { label: "Last contact", get: (r) => recDate(r, "lastContactedAt", "lastTouchAt", "date") },
    ];
    if (key === "uniqueCompaniesContacted") return [
      { label: "Company", get: (r) => recStr(r, "name", "company", "companyName") },
      { label: "Contacts", get: (r) => recStr(r, "people", "contacts") },
      { label: "Requisitions", get: (r) => recStr(r, "requisitions") },
      { label: "Referrals", get: (r) => recStr(r, "referrals") },
    ];
    if (key === "requisitionsCollected" || key.startsWith("stageMovements:")) return reqCols;
    if (key === "referralsSent" || key === "interviews" || key === "offers" || key === "hires") return referralCols;
    if (key === "outreachAttempts" || key === "meaningfulConversations" || key === "followUpsDue" || key === "followUpsOverdue" || key === "followUpsCompleted") return touchCols;
    return [
      { label: "Date", get: (r) => recDate(r, "date", "occurredAt", "createdAt") },
      { label: "Activity", get: (r) => recStr(r, "action", "type", "label", "title") },
      { label: "Details", get: (r) => recStr(r, "entityLabel", "details", "notes", "summary") },
      { label: "By", get: (r) => recStr(r, "actorName", "actor") },
    ];
  }
  const recCols = recordColumnsFor(reportDrill);
  const trend = newReport?.trend || [];
  const trendMax = Math.max(1, ...trend.map((t) => numOr(t.outreachAttempts)));
  const cohort = newReport?.cohortConversion;
  const records = newReport?.records || [];
  const totalRecords = numOr(newReport?.totalRecords, records.length);
  const reportLimit = numOr(newReport?.limit, 20);
  const totalPages = Math.max(1, Math.ceil(totalRecords / reportLimit));
  const reportEmptyKind: "conversations" | "records" | "filters" =
    hasReportFilters ? "filters"
    : (numOr(kpis?.meaningfulConversations) === 0 && numOr(kpis?.outreachAttempts) === 0) ? "conversations"
    : "records";

  // Requisitions stuck at Step 2: a New requisition with no contact person
  // found yet for the company — these must shout at the top of the dashboard.
  // A person counts as attached when linked directly OR by company match
  // (the same rule the backend auto-attach uses).
  const needsContact = useMemo(() => reqs.filter((r) => {
    if (r.status !== "New") return false;
    return !people.some((p) => p.requisitionId === r._id || sameCompany(p.company, r.company));
  }), [reqs, people]);
  function openAddContact(req: RequisitionDTO) {
    openPersonForm({ company: req.company, requisitionId: req._id, connectionStatus: "To Contact" });
  }

  // ---- Dashboard overview (green premium redesign, 2026-12-29) ----
  // Every count comes from live data. API values (stats) win when present;
  // the client-side fallback computes the same count from the lists the
  // dashboard already loaded, so a card never shows "—" or blank while
  // the API lags. No number here is invented.
  const overview = useMemo(() => {
    const byStage = stats?.byStage || {};
    const stageCount = (s: string) => byStage[s] ?? reqs.filter((r) => r.status === s).length;
    // Visits: Touchpoint type "Visit". Distinct companies visited: the
    // visit's companyId, else the company of its linked requisition/person.
    const visitTouch = allTouch.filter((t) => t.type === "Visit");
    const companyVisits = stats?.companyVisits ?? visitTouch.length;
    const companiesVisited = stats?.companiesVisited ?? new Set(
      visitTouch.map((t) => {
        if (t.companyId) return `id:${t.companyId}`;
        const r = t.requisitionId ? reqById[t.requisitionId] : undefined;
        if (r) return `name:${r.company.trim().toLowerCase()}`;
        const p = t.personId ? personById[t.personId] : undefined;
        return p ? `name:${p.company.trim().toLowerCase()}` : "";
      }).filter(Boolean),
    ).size;
    const shortlistingCandidates = stats?.shortlistingCandidates ?? candidates.filter((c) => c.status === "Shortlisted").length;
    const referredCandidates = stats?.referredCandidates ?? candidates.filter((c) => c.status === "Sent as Referral").length;
    const placedCandidates = stats?.placed ?? candidates.filter((c) => c.status === "Placed").length;
    const hiredCount = stats?.hiredCount ?? placedCandidates;
    const totalReqs = stats?.totalRequisitions ?? reqs.length;
    const pipeline = (["New", "Contacting", "Booked", "Shortlisting", "Referred", "Placed"] as const).map((s) => ({ stage: s, count: stageCount(s) }));
    return {
      companyVisits, companiesVisited,
      totalReqs,
      newCount: stageCount("New"),
      contactingCount: stageCount("Contacting"),
      // Candidates sorting, ongoing: requisitions in Shortlisting PLUS
      // candidates with status Shortlisted (both halves shown in the subtext).
      sorting: stageCount("Shortlisting") + shortlistingCandidates,
      shortlistingCandidates, shortlistingReqs: stageCount("Shortlisting"),
      // Referred: requisitions in Referred PLUS candidates Sent as Referral.
      referred: stageCount("Referred") + referredCandidates,
      referredCandidates, referredReqs: stageCount("Referred"),
      hiredCount, placedCandidates, placedReqs: stageCount("Placed"),
      closedCount: stageCount("Closed"),
      companiesEngaged: companies.length,
      activePartners: partneredCount,
      // Live progress-ring fractions per card (0–100). Each is a share of
      // live data: visited / engaged, active / total requisitions,
      // shortlisted / all candidates, referred / all candidates,
      // placed / (referred + placed), partners / engaged.
      ring: {
        visits: companies.length > 0 ? (companiesVisited / companies.length) * 100 : 0,
        requisitions: totalReqs > 0 ? ((totalReqs - stageCount("Closed")) / totalReqs) * 100 : 0,
        sorting: candidates.length > 0 ? (shortlistingCandidates / candidates.length) * 100 : 0,
        referred: candidates.length > 0 ? (referredCandidates / candidates.length) * 100 : 0,
        hired: referredCandidates + placedCandidates > 0 ? (placedCandidates / (referredCandidates + placedCandidates)) * 100 : 0,
        companies: companies.length > 0 ? (partneredCount / companies.length) * 100 : 0,
      },
      pipeline,
    };
  }, [stats, reqs, allTouch, candidates, companies, partneredCount, reqById, personById]);

  // Hero greeting: time-aware ("Good morning/afternoon/evening") from the
  // client clock, and today's date — both live, never invented.
  const greetingHour = new Date().getHours();
  const greeting = greetingHour < 12 ? "Good morning" : greetingHour < 17 ? "Good afternoon" : "Good evening";
  const todayLabel = new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

  // Attention strip: the four things that need action today, from live
  // data only. API follow-up counts win when present; the Today memo is
  // the fallback. Total 0 → the strip shows one "All clear" tile.
  const attention = useMemo(() => {
    const overdue = stats?.followUpsOverdue ?? today.overdue.length;
    const dueToday = stats?.followUpsDue ?? today.dueToday.length;
    const waiting = today.waiting.length;
    const contact = needsContact.length;
    return { overdue, dueToday, waiting, contact, total: overdue + dueToday + waiting + contact };
  }, [stats, today, needsContact]);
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
    setFormError("");
    try {
      const payload = { ...reqForm, skills: asList(reqForm.skillsText || (reqForm.skills || []).join(", ")), tags: asList(reqForm.tagsText || (reqForm.tags || []).join(", ")) };
      delete (payload as Record<string, unknown>).skillsText;
      delete (payload as Record<string, unknown>).tagsText;
      if (reqForm._id) await api(`/api/requisitions/${reqForm._id}`, { method: "PUT", body: JSON.stringify(payload) });
      else await api("/api/requisitions", { method: "POST", body: JSON.stringify(payload) });
      setReqForm(null); load(); returnAfterSave(payload as RequisitionDTO);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Could not save the requisition. Please try again.");
    }
  }
  async function savePerson(e: React.FormEvent) {
    e.preventDefault();
    if (!personForm) return;
    setFormError("");
    try {
      if (personForm._id) await api(`/api/people/${personForm._id}`, { method: "PUT", body: JSON.stringify(personForm) });
      else await api("/api/people", { method: "POST", body: JSON.stringify(personForm) });
      setPersonForm(null); load(); returnAfterSave();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Could not save the person. Please try again.");
    }
  }
  async function saveCand(e: React.FormEvent) {
    e.preventDefault();
    if (!candForm) return;
    setFormError("");
    try {
      const payload = { ...candForm, skills: asList(candForm.skillsText || (candForm.skills || []).join(", ")) };
      delete (payload as Record<string, unknown>).skillsText;
      if (candForm._id) await api(`/api/candidates/${candForm._id}`, { method: "PUT", body: JSON.stringify(payload) });
      else await api("/api/candidates", { method: "POST", body: JSON.stringify(payload) });
      setCandForm(null); load(); returnAfterSave();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Could not save the candidate. Please try again.");
    }
  }
  async function saveTouchpoint(e: React.FormEvent) {
    e.preventDefault();
    if (!tpForm) return;
    setFormError("");
    try {
      const payload = { ...tpForm, personId: tpForm.personId || undefined, requisitionId: tpForm.requisitionId || undefined, nextFollowUpDate: tpForm.nextFollowUpDate || undefined };
      if (tpForm._id) await api(`/api/touchpoints/${tpForm._id}`, { method: "PUT", body: JSON.stringify(payload) });
      else await api("/api/touchpoints", { method: "POST", body: JSON.stringify(payload) });
      setTpForm(null); load(); returnAfterSave();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Could not save the note. Please try again.");
    }
  }
  async function saveTask(e: React.FormEvent) {
    e.preventDefault();
    if (!taskForm || !taskForm.title.trim()) return;
    setFormError("");
    try {
      const rel = reqs.find((r) => r._id === taskForm.relatedId);
      await api("/api/tasks", { method: "POST", body: JSON.stringify({ title: taskForm.title.trim(), priority: taskForm.priority, dueDate: taskForm.dueDate || undefined, assignedTo: taskForm.assignedTo || undefined, relatedType: rel ? "requisition" : "general", relatedId: rel ? rel._id : undefined, relatedLabel: rel ? `${rel.company} · ${rel.role}` : undefined }) });
      setTaskForm(null); load();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Could not save the task. Please try again.");
    }
  }
  async function toggleTask(t: TaskDTO) {
    try {
      await api(`/api/tasks/${t._id}`, { method: "PUT", body: JSON.stringify({ done: !t.done }) });
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update the task.");
    }
  }
  // Archive, not delete: the record is hidden but restorable by an Admin,
  // and its history (notes, links) stays intact.
  async function remove(kind: "requisitions" | "people" | "candidates" | "tasks" | "touchpoints", id: string) {
    if (!isAdmin) return;
    if (!confirm("Archive this record? It will be hidden, but an Admin can restore it later.")) return;
    try {
      await api(`/api/${kind}/${id}`, { method: "DELETE" });
      load(); if (kind === "requisitions") setDetail(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not archive the record.");
    }
  }
  async function saveUser(e: React.FormEvent) {
    e.preventDefault();
    if (!userForm) return;
    setFormError("");
    try {
      await api("/api/auth/users", { method: "POST", body: JSON.stringify(userForm) });
      setUserForm(null); load();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Could not create the user. Please try again.");
    }
  }
  async function setUserActive(id: string, isActive: boolean) {
    try {
      await api(`/api/auth/users/${id}`, { method: "PATCH", body: JSON.stringify({ isActive }) });
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update the user.");
    }
  }
  async function logout() {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      window.location.href = "/login";
    }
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
    try {
      const j = await api<{ imported: number; errors: string[] }>("/api/import", { method: "POST", body: JSON.stringify({ kind: importKind, rows: importPreview }) });
      setImportResult(`Imported ${j.imported} ${importKind}. ${j.errors.length ? "Errors: " + j.errors.slice(0, 5).join(" | ") : ""}`);
      setImportPreview([]);
      load();
    } catch (err) {
      setImportResult(err instanceof Error ? `Import failed: ${err.message}` : "Import failed. Please try again.");
    }
  }

  return (
    <div className="shell">
      <aside className="sidebar">
        <BrandLockup />
        <nav className="sidenav">
          {[
            { id: "dashboard", label: "Dashboard", icon: "grid" as const },
            // PAUSED: Today entry removed 2026-12-08 (user request). Restore by re-adding:
            // { id: "today", label: "Today", icon: "calendar" as const },
            { id: "requisitions", label: "Requisitions", icon: "briefcase" as const },
            { id: "people", label: "People", icon: "users" as const },
            { id: "candidates", label: "Candidates", icon: "person" as const },
            { id: "companies", label: "Companies", icon: "building" as const },
            { id: "reports", label: "Reports", icon: "chart" as const },
          ].map((n) => (
            <button key={n.id} className={nav === n.id ? "navitem active" : "navitem"} onClick={() => { setNav(n.id); window.scrollTo({ top: 0 }); }}>
              <span className="navlabel"><Icon name={n.icon} size={16} />{n.label}</span>
              {n.id === "requisitions" && needsContact.length > 0 && <span className="navcount">{needsContact.length}</span>}
            </button>
          ))}
        </nav>
        <button className="btn" onClick={() => openReqForm({ source: "Facebook", status: "New", priority: "Medium", headcount: 1, receivedDate: new Date().toISOString().slice(0, 10) })}>+ New requisition</button>
        {isAdmin && <button className="btn secondary" onClick={openImport}>Import CSV</button>}
        {authEnabled && me && (
          <div className="meta" style={{ marginTop: 8 }}>
            Signed in as {me.name} ({me.role})
            {" · "}
            <button className="linkbtn" onClick={logout}>Sign out</button>
          </div>
        )}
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
      <section className="overview-hero">
        <div className="overview-hero-top">
          <div>
            <div className="kicker">PR · Partner Relation Management</div>
            <div className="hero-date">{todayLabel}</div>
            <h1>{greeting}, welcome back</h1>
            <p className="hero-sub">Visits, requisitions, sorting, referrals and hires — everything about your partner companies, all in one place.</p>
            <div className="headsearch" style={{ marginTop: 16 }}>
              <input placeholder="Search company, role, skill…" value={reqSearch} onChange={(e) => setReqSearch(e.target.value)} />
              <button className="btn" onClick={() => openReqForm({ source: "Facebook", status: "New", priority: "Medium", headcount: 1, receivedDate: new Date().toISOString().slice(0, 10) })}>+ New requisition</button>
            </div>
          </div>
          <div className="overview-art"><OverviewHeroArt /></div>
        </div>
        {/* ---- ATTENTION — what needs action today, live data only.
             Each tile goes to the right view. ---- */}
        <div className="attention-strip">
          <span className="attention-label">Needs your attention today</span>
          {attention.total === 0 ? (
            <div className="attention-item allclear">
              <span className="attention-icontile"><Icon name="check" size={20} /></span>
              <span><b>All clear</b><span className="attention-lbl">Nothing overdue, nothing waiting — you&rsquo;re on top of it.</span></span>
            </div>
          ) : (
            <>
              {attention.overdue > 0 && (
                <button type="button" className="attention-item warn" onClick={() => { changeTemplate("followup"); setNav("reports"); window.scrollTo({ top: 0 }); }}>
                  <span className="attention-icontile"><Icon name="clock" size={20} /></span>
                  <span><b>{attention.overdue}</b><span className="attention-lbl">Follow-up{attention.overdue === 1 ? "" : "s"} overdue</span></span>
                </button>
              )}
              {attention.dueToday > 0 && (
                <button type="button" className="attention-item" onClick={() => { changeTemplate("followup"); setNav("reports"); window.scrollTo({ top: 0 }); }}>
                  <span className="attention-icontile"><Icon name="calendar" size={20} /></span>
                  <span><b>{attention.dueToday}</b><span className="attention-lbl">Follow-up{attention.dueToday === 1 ? "" : "s"} due today</span></span>
                </button>
              )}
              {attention.waiting > 0 && (
                <button type="button" className="attention-item" onClick={() => { changeTemplate("followup"); setNav("reports"); window.scrollTo({ top: 0 }); }}>
                  <span className="attention-icontile"><Icon name="chat" size={20} /></span>
                  <span><b>{attention.waiting}</b><span className="attention-lbl">Waiting for a reply</span></span>
                </button>
              )}
              {attention.contact > 0 && (
                <button type="button" className="attention-item" onClick={() => { setNav("people"); setShowToEstablish(true); setPersonStatus(""); window.scrollTo({ top: 0 }); }}>
                  <span className="attention-icontile"><Icon name="alert" size={20} /></span>
                  <span><b>{attention.contact}</b><span className="attention-lbl">{attention.contact === 1 ? "Company needs" : "Companies need"} a contact person</span></span>
                </button>
              )}
            </>
          )}
        </div>
      </section>

      {needsContact.length > 0 && (
        <div className="needscontact" role="alert">
          <div className="needscontact-main">
            <span className="needscontact-badge"><Icon name="alert" size={18} /></span>
            <div>
              <b>{needsContact.length} {needsContact.length === 1 ? "company needs" : "companies need"} a contact person</b>
              <span className="needscontact-sub"> — {needsContact.map((r) => `${r.company} (${r.role})`).join(", ")} — Step 2: find who to contact at each company before you can follow up or book it.</span>
            </div>
            <div className="needscontact-art"><SpotArt kind="companies" width={120} height={82} /></div>
          </div>
          <div className="needscontact-btns">
            {needsContact.map((r) => (
              <button key={r._id} className="btn small" onClick={() => openAddContact(r)}>+ Add contact person — {r.company}</button>
            ))}
          </div>
        </div>
      )}

      {/* ---- OVERVIEW — one consolidated row of 6 illustrated cards
           (replaces the old 4 stage cards + summary line; no number is
           shown twice). Each card: icon tile + big number + label + subtext. ---- */}
      <div className="overview-grid">
        <div className="overview-card">
          <div className="overview-cardtop">
            <span className="overview-icontile tile-blue"><Icon name="pin" size={22} /></span>
            <MiniRing pct={overview.ring.visits} color="#7C9CF5" label={`${Math.round(overview.ring.visits)}% of engaged companies visited`} />
          </div>
          <div className="n">{overview.companyVisits}</div>
          <div className="l">Company visits</div>
          <div className={overview.companyVisits === 0 ? "s zero" : "s"}>{overview.companiesVisited > 0 ? `${overview.companiesVisited} ${overview.companiesVisited === 1 ? "company" : "companies"} visited` : "No visits logged yet — log your first visit"}</div>
        </div>
        <div className="overview-card">
          <div className="overview-cardtop">
            <span className="overview-icontile"><Icon name="briefcase" size={22} /></span>
            <MiniRing pct={overview.ring.requisitions} color="#3F6212" label={`${Math.round(overview.ring.requisitions)}% of requisitions still open`} />
          </div>
          <div className="n">{overview.totalReqs}</div>
          <div className="l">Requisitions collected</div>
          <div className={overview.totalReqs === 0 ? "s zero" : "s"}>{overview.totalReqs > 0 ? `${overview.newCount} new · ${overview.contactingCount} contacting` : "No requisitions yet — add your first one"}</div>
        </div>
        <div className="overview-card">
          <div className="overview-cardtop">
            <span className="overview-icontile tile-blue"><Icon name="users" size={22} /></span>
            <MiniRing pct={overview.ring.sorting} color="#7C9CF5" label={`${Math.round(overview.ring.sorting)}% of candidates shortlisted`} />
          </div>
          <div className="n">{overview.sorting}</div>
          <div className="l">Candidates sorting</div>
          <div className={overview.sorting === 0 ? "s zero" : "s"}>{overview.sorting > 0 ? `${overview.shortlistingCandidates} candidates shortlisted · ${overview.shortlistingReqs} requisitions in Shortlisting` : "Nothing in Shortlisting yet — shortlist a candidate"}</div>
        </div>
        <div className="overview-card">
          <div className="overview-cardtop">
            <span className="overview-icontile"><Icon name="arrow" size={22} /></span>
            <MiniRing pct={overview.ring.referred} color="#3F6212" label={`${Math.round(overview.ring.referred)}% of candidates referred`} />
          </div>
          <div className="n">{overview.referred}</div>
          <div className="l">Referred</div>
          <div className={overview.referred === 0 ? "s zero" : "s"}>{overview.referred > 0 ? `${overview.referredCandidates} candidates sent · ${overview.referredReqs} requisitions referred` : "No referrals sent yet — send your first referral"}</div>
        </div>
        <div className="overview-card">
          <div className="overview-cardtop">
            <span className="overview-icontile tile-navy"><Icon name="star" size={22} /></span>
            <MiniRing pct={overview.ring.hired} color="#3F6212" label={`${Math.round(overview.ring.hired)}% of referred candidates placed`} />
          </div>
          <div className="n">{overview.hiredCount}</div>
          <div className="l">Hired / Placed</div>
          <div className={overview.hiredCount === 0 ? "s zero" : "s"}>{overview.hiredCount > 0 ? `${overview.placedCandidates} candidates placed · ${overview.placedReqs} requisitions placed` : "No hires yet — the first placement will show here"}</div>
        </div>
        <div className="overview-card">
          <div className="overview-cardtop">
            <span className="overview-icontile tile-blue"><Icon name="building" size={22} /></span>
            <MiniRing pct={overview.ring.companies} color="#7C9CF5" label={`${Math.round(overview.ring.companies)}% of companies are active partners`} />
          </div>
          <div className="n">{overview.companiesEngaged}</div>
          <div className="l">Companies engaged</div>
          <div className={overview.companiesEngaged === 0 ? "s zero" : "s"}>{overview.companiesEngaged > 0 ? `${overview.activePartners} active partners` : "No companies yet — add your first requisition"}</div>
        </div>
      </div>

      {/* ---- PIPELINE JOURNEY — connected steps New → Placed, live counts.
           A step is a button: it opens the Requisitions view filtered to that stage. ---- */}
      <section className="card pipeline-card">
        <div className="sectionhead">
          <span className="sect-icontile"><Icon name="chart" size={20} /></span>
          <div>
            <h2>Pipeline — where every requisition stands</h2>
            <p className="sub">Live counts from the requisitions you have collected. Click a step to see those requisitions.</p>
          </div>
        </div>
        {overview.totalReqs === 0 ? (
          <div className="overview-empty">
            <ReportEmptyArt kind="records" />
            <div>
              <h3>No requisitions in the pipeline yet</h3>
              <p>Add your first requisition and it will appear here, moving from New all the way to Placed.</p>
              <button className="btn" onClick={() => openReqForm({ source: "Facebook", status: "New", priority: "Medium", headcount: 1, receivedDate: new Date().toISOString().slice(0, 10) })}>+ Add your first requisition</button>
            </div>
          </div>
        ) : (
          <>
            <div className="pipeline-track" role="img" aria-label={`Pipeline: ${overview.pipeline.map((p) => `${p.stage} ${p.count}`).join(", ")}`}>
              {overview.pipeline.map((p) => (
                <i key={p.stage} style={{ width: `${overview.totalReqs > 0 ? (p.count / overview.totalReqs) * 100 : 0}%`, background: stageColor(p.stage) }} />
              ))}
            </div>
            <div className="pipe-journey">
              {overview.pipeline.map((p, i) => (
                <Fragment key={p.stage}>
                  {i > 0 && <span className="pipe-connector" aria-hidden="true" />}
                  <button type="button" className="pipe-node" onClick={() => { setStageFilter(p.stage); setNav("requisitions"); window.scrollTo({ top: 0 }); }} title={`Show ${p.stage} requisitions`}>
                    <span className="pipe-circle" style={{ background: stageColor(p.stage), color: stageIconColor(p.stage) }}><Icon name={stageIcon(p.stage)} size={20} /></span>
                    <span className="pipe-label">{p.stage}</span>
                    <b className="pipe-count">{p.count}</b>
                  </button>
                </Fragment>
              ))}
            </div>
          </>
        )}
      </section>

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
          <span className="sect-icontile"><Icon name="briefcase" size={20} /></span>
          <div>
            <h2>Recently added</h2>
            <p className="sub">The newest requisitions — click one to see its status and next step.</p>
          </div>
          <button className="linkbtn" onClick={() => setNav("requisitions")}>View all requisitions →</button>
        </div>
        {recentReqs.length === 0 && (
          <div className="overview-empty">
            <ReportEmptyArt kind="records" />
            <div>
              <h3>No requisitions yet</h3>
              <p>Add your first requisition and it will show up here with its status and next step.</p>
              <button className="btn" onClick={() => openReqForm({ source: "Facebook", status: "New", priority: "Medium", headcount: 1, receivedDate: new Date().toISOString().slice(0, 10) })}>+ Add your first requisition</button>
            </div>
          </div>
        )}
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

      {/* ---- USERS — Admin only, and only while auth is enabled ---- */}
      {isAdmin && authEnabled && (
        <section className="card">
          <div className="sectionhead">
            <span className="sect-icontile"><Icon name="users" size={20} /></span>
            <div>
              <h2>Users</h2>
              <p className="sub">Who can sign in. Admins can do everything; Members can create and update records but cannot archive, import, export, or manage users.</p>
            </div>
            <button className="btn" onClick={() => { closeAllModals(); setUserForm({ name: "", email: "", password: "", role: "Member" }); }}>+ Add user</button>
          </div>
          {users.length === 0 && (
            <div className="overview-empty">
              <SpotArt kind="people" />
              <div>
                <h3>No users yet</h3>
                <p>Add a user above — Admins can do everything; Members can create and update records.</p>
              </div>
            </div>
          )}
          {users.map((u) => (
            <div key={u.id} className="recentrow">
              <div>
                <b>{u.name}</b>
                <div className="meta">{u.email} · {u.role}{u.isActive ? "" : " · deactivated"}{u.lastLoginAt ? ` · Last sign-in ${fmtDate(u.lastLoginAt)}` : ""}</div>
              </div>
              {u.id !== me?.id && (
                <button className="linkbtn" onClick={() => setUserActive(u.id, !u.isActive)}>
                  {u.isActive ? "Deactivate" : "Reactivate"}
                </button>
              )}
            </div>
          ))}
        </section>
      )}
        </>
      )}

      {/* ---- TODAY — its own view ---- */}
      {/* PAUSED (2026-12-08, user request): Today view hidden from the UI for now.
          Code kept intact below; restore by re-adding the sidebar nav entry and
          removing this TODAY_PAUSED gate (and the setNav redirect above). */}
      {!TODAY_PAUSED && nav === "today" && (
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
          <h3 style={{ marginTop: 16 }}>To-do list</h3>
          {formError && taskForm && <p className="formerror" role="alert">{formError}</p>}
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
              <input type="checkbox" checked={t.done} onChange={() => toggleTask(t)} aria-label={`Mark done: ${t.title}`} />
              <span className={t.done ? "taskdone" : ""}><b>{t.title}</b></span>
              <span className={`pill priority ${t.priority === "High" ? "high" : t.priority === "Low" ? "low" : "medium"}`}>{t.priority}</span>
              <span className="meta">{t.dueDate ? `Due ${fmtDate(t.dueDate)}` : "No due date"}</span>
              {t.assignedTo && <span className="meta">→ {t.assignedTo}</span>}
              {t.relatedLabel && <span className="meta">{t.relatedLabel}</span>}
              {isAdmin && <button className="linkbtn" onClick={() => remove("tasks", t._id)}>Delete</button>}
            </div>
          ))}
          {tasks.filter((t) => t.done).slice(0, 5).map((t) => (
            <div key={t._id} className="taskrow done">
              <input type="checkbox" checked onChange={() => toggleTask(t)} aria-label={`Reopen: ${t.title}`} />
              <span className="taskdone">{t.title}</span>
              <span className="meta">Done</span>
            </div>
          ))}
          {due.length > 0 && (
            <p className="meta" style={{ marginTop: 8 }}>{due.length} overdue follow-up(s) — see the columns above.</p>
          )}
        </section>
      )}

      {/* ---- REPORTS — its own view ---- */}
      {nav === "reports" && (
        <section className="card anchor" id="reports">
          <div className="sectionhead">
            <span className="sect-icontile"><Icon name="chart" size={20} /></span>
            <div>
              <h2>Reports</h2>
              <p className="sub">What did you do — people talked to, requisitions in, booked, resumes shortlisted. Pick a report, a period and filters; click any number to see the records behind it.</p>
            </div>
            <div className="reportactions">
              {isAdmin && (
                <>
                  <a className="btn secondary" href={exportUrl("xlsx")}>Download Excel (.xlsx)</a>
                  <a className="btn secondary" href={exportUrl("csv")}>Download CSV</a>
                </>
              )}
              <button className="btn" onClick={() => window.print()}>Print report</button>
            </div>
          </div>

          {/* (b) Report selector */}
          <div className="reporttabs" role="tablist" aria-label="Report type">
            {REPORT_TEMPLATES.map((t) => (
              <button key={t.id} type="button" role="tab" aria-selected={reportTemplate === t.id} className={reportTemplate === t.id ? "reporttab active" : "reporttab"} onClick={() => changeTemplate(t.id)}>{t.label}</button>
            ))}
          </div>

          {/* (c) Period + filter bar */}
          <div className="reportfilters">
            <div className="reportfilterrow">
              <div className="reportfield">
                <label htmlFor="report-period">Period</label>
                <select id="report-period" value={reportPeriod} onChange={(e) => changePeriod(e.target.value as ReportPeriodKey)}>
                  {PERIOD_OPTIONS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                </select>
              </div>
              {reportPeriod === "custom" && (
                <>
                  <div className="reportfield">
                    <label htmlFor="report-from">From</label>
                    <input id="report-from" type="date" value={reportFrom} onChange={(e) => { setReportFrom(e.target.value); setReportPage(1); }} />
                  </div>
                  <div className="reportfield">
                    <label htmlFor="report-to">To</label>
                    <input id="report-to" type="date" value={reportTo} onChange={(e) => { setReportTo(e.target.value); setReportPage(1); }} />
                  </div>
                </>
              )}
            </div>
            <div className="reportfilterrow">
              <div className="reportfield">
                <label htmlFor="report-company">Company</label>
                <select id="report-company" value={fCompany} onChange={(e) => { setFCompany(e.target.value); setReportPage(1); }}>
                  <option value="">All companies</option>
                  {companies.filter((c) => c._id).map((c) => <option key={c._id} value={c._id || ""}>{c.company}</option>)}
                </select>
              </div>
              <div className="reportfield">
                <label htmlFor="report-person">Person</label>
                <select id="report-person" value={fPerson} onChange={(e) => { setFPerson(e.target.value); setReportPage(1); }}>
                  <option value="">All people</option>
                  {people.map((p) => <option key={p._id} value={p._id}>{p.name} · {p.company}</option>)}
                </select>
              </div>
              <div className="reportfield">
                <label htmlFor="report-source">Source</label>
                <select id="report-source" value={fSource} onChange={(e) => { setFSource(e.target.value); setReportPage(1); }}>
                  <option value="">All sources</option>
                  {SOURCES.map((s) => <option key={s}>{s}</option>)}
                </select>
              </div>
              <div className="reportfield">
                <label htmlFor="report-channel">Channel</label>
                <select id="report-channel" value={fChannel} onChange={(e) => { setFChannel(e.target.value); setReportPage(1); }}>
                  <option value="">All channels</option>
                  {TOUCH_TYPES.map((t) => <option key={t}>{t}</option>)}
                </select>
              </div>
              <div className="reportfield">
                <label htmlFor="report-stage">Stage</label>
                <select id="report-stage" value={fStage} onChange={(e) => { setFStage(e.target.value); setReportPage(1); }}>
                  <option value="">All stages</option>
                  {STAGES.map((s) => <option key={s}>{s}</option>)}
                </select>
              </div>
              <div className="reportfield">
                <label htmlFor="report-outcome">Outcome</label>
                <select id="report-outcome" value={fOutcome} onChange={(e) => { setFOutcome(e.target.value); setReportPage(1); }}>
                  <option value="">All outcomes</option>
                  {outcomeOptions.map((o) => <option key={o}>{o}</option>)}
                </select>
              </div>
              <div className="reportfield">
                <label htmlFor="report-reply">Reply status</label>
                <select id="report-reply" value={fReply} onChange={(e) => { setFReply(e.target.value); setReportPage(1); }}>
                  <option value="">All reply statuses</option>
                  {REPLY_STATUSES.map((s) => <option key={s}>{s}</option>)}
                </select>
              </div>
              <div className="reportfield">
                <label htmlFor="report-priority">Priority</label>
                <select id="report-priority" value={fPriority} onChange={(e) => { setFPriority(e.target.value); setReportPage(1); }}>
                  <option value="">All priorities</option>
                  <option>High</option><option>Medium</option><option>Low</option>
                </select>
              </div>
            </div>
            {hasReportFilters && (
              <div className="reportchips">
                {reportChips.map((chip) => (
                  <span key={chip.key} className="reportchip">{chip.label}<button type="button" onClick={chip.clear} aria-label={`Remove filter ${chip.label}`}>×</button></span>
                ))}
                <button type="button" className="linkbtn" onClick={clearReportFilters}>Clear all</button>
              </div>
            )}
            <p className="reportmeta">
              {newReport?.period?.label || PERIOD_OPTIONS.find((p) => p.id === reportPeriod)?.label || reportPeriod}
              {newReport?.period?.from && newReport?.period?.to ? ` · ${fmtDate(newReport.period.from)} – ${fmtDate(newReport.period.to)}` : ""}
              {" · "}Timezone Asia/Dhaka
              {newReport?.generatedAt ? ` · Generated ${new Date(newReport.generatedAt).toLocaleString()}` : ""}
            </p>
          </div>

          {reportLoading && <div className="reportloading" role="status">Loading report…</div>}
          {reportError && !reportLoading && <div className="setup" role="alert"><p>{reportError}</p></div>}

          {!reportLoading && !reportError && !newReport && (
            <div className="reportempty">
              <ReportEmptyArt kind="records" />
              <h3>No report data yet</h3>
              <p className="meta">Add requisitions and log a conversation first — then this report will fill in.</p>
            </div>
          )}

          {!reportLoading && !reportError && newReport && (
            <>
              {/* (d) KPI cards — click one to drill down into its records */}
              <div className="kpigrid">
                {kpiDefs.map((k, i) => (
                  <button key={k.key} type="button" className={(reportDrill === k.key ? "kpicard active" : "kpicard") + (i === 0 ? " grad" : "")} onClick={() => { setReportDrill(reportDrill === k.key ? "" : k.key); setReportPage(1); }} title={`Show ${k.label.toLowerCase()} records`}>
                    <span className="n">{k.value}</span>
                    <span className="l">{k.label}</span>
                  </button>
                ))}
              </div>
              <p className="summaryline">Waiting for reply: {numOr(kpis?.waitingForReply)}{kpis?.distinctCandidatesReferred != null ? ` · ${kpis.distinctCandidatesReferred} distinct candidates referred` : ""}{kpis?.distinctRequisitionsReferred != null ? ` · across ${kpis.distinctRequisitionsReferred} requisitions` : ""} · Click a number to see its records below.</p>

              {/* (d2) Text report — plain-text summary of this report, copy-paste friendly */}
              <div className="textreport">
                <div className="sectionhead">
                  <div>
                    <h3>Text report</h3>
                    <p className="sub">Plain-text summary of this report — copy and share it anywhere.</p>
                  </div>
                  <button type="button" className="btn secondary" onClick={copyTextReport} disabled={!textReport}>
                    {textCopied ? "Copied ✓" : "Copy text"}
                  </button>
                </div>
                <pre className="textreportbody">{textReport || "Preparing text report…"}</pre>
                {textCopied && <p className="meta" role="status">Copied to clipboard.</p>}
              </div>

              {/* (e) Trend — day by day */}
              <h3>Trend — day by day</h3>
              {trend.length === 0 ? (
                <div className="reportempty">
                  <ReportEmptyArt kind="records" />
                  <h3>No activity in this period yet</h3>
                  <p className="meta">Log a touchpoint or collect a requisition and it will show up here.</p>
                </div>
              ) : (
                <div style={{ marginBottom: 16 }}>
                  {trend.map((t) => (
                    <div key={t.date || t.label} className="barrow">
                      <span className="barlabel">{t.label || fmtDate(t.date)}</span>
                      <div className="bar"><div className="barfill" style={{ width: `${Math.max((numOr(t.outreachAttempts) / trendMax) * 100, numOr(t.outreachAttempts) > 0 ? 2 : 0)}%` }} /></div>
                      <span className="meta">{numOr(t.outreachAttempts)} outreach · {numOr(t.meaningfulConversations)} conversations · {numOr(t.requisitionsCollected)} requisitions · {numOr(t.referralsSent)} referrals</span>
                    </div>
                  ))}
                </div>
              )}

              {/* (f) Cohort conversion */}
              <div className="cohortbox">
                <h3>Cohort conversion</h3>
                <p className="sub">Of the requisitions collected in this period…</p>
                {cohort == null || numOr(cohort.cohortSize) === 0 ? (
                  <div className="cohort-empty">
                    <SpotArt kind="requisitions" width={96} height={66} />
                    <p>Collected: — · Booked: — · Referred: — · Placed: — (no requisitions were collected in this period, so there is nothing to convert yet).</p>
                  </div>
                ) : (
                  <div className="cohortrow">
                    <div className="cohortstat"><b>{numOr(cohort.cohortSize)}</b><span>Collected</span></div>
                    <div className="cohortstat"><b>{numOr(cohort.booked)}</b><span>Booked · {pctOr(cohort.bookedPct)}</span></div>
                    <div className="cohortstat"><b>{numOr(cohort.referred)}</b><span>Referred · {pctOr(cohort.referredPct)}</span></div>
                    <div className="cohortstat"><b>{numOr(cohort.placed)}</b><span>Placed · {pctOr(cohort.placedPct)}</span></div>
                  </div>
                )}
              </div>

              {/* (g) Records — current drill-down, or the period's activity */}
              <div className="sectionhead">
                <div>
                  <h2>{reportDrill ? `Records — ${drillLabel}` : "Activity in this period"}</h2>
                  <p className="sub">Showing {records.length} of {totalRecords} record(s){reportDrill ? ` for “${drillLabel}”` : ""}.</p>
                </div>
                {reportDrill && <button className="btn secondary small" onClick={() => { setReportDrill(""); setReportPage(1); }}>Show period activity</button>}
              </div>
              {records.length === 0 ? (
                <div className="reportempty">
                  <ReportEmptyArt kind={reportEmptyKind} />
                  {reportEmptyKind === "filters" ? (
                    <><h3>No results for these filters</h3><p className="meta">Try clearing a filter or widening the period.</p><button className="btn secondary small" onClick={clearReportFilters}>Clear all filters</button></>
                  ) : reportEmptyKind === "conversations" ? (
                    <><h3>No conversations in this period yet</h3><p className="meta">Log a touchpoint and it will show up here.</p></>
                  ) : (
                    <><h3>No records in this period</h3><p className="meta">Nothing to show for this report and period yet.</p></>
                  )}
                </div>
              ) : (
                <>
                  <div className="recordswrap">
                    <table className="recordstable">
                      <thead><tr>{recCols.map((col) => <th key={col.label}>{col.label}</th>)}</tr></thead>
                      <tbody>
                        {records.map((r, i) => (
                          <tr key={r._id || `${reportDrill}-${reportPage}-${i}`}>
                            {recCols.map((col) => <td key={col.label}>{col.get(r)}</td>)}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="reportpager">
                    <span className="meta">Showing {records.length} of {totalRecords} · Page {reportPage} of {totalPages}</span>
                    <span className="reportactions">
                      <button className="btn secondary small" disabled={reportPage <= 1} onClick={() => setReportPage(reportPage - 1)}>← Prev</button>
                      <button className="btn secondary small" disabled={reportPage >= totalPages} onClick={() => setReportPage(reportPage + 1)}>Next →</button>
                    </span>
                  </div>
                </>
              )}
            </>
          )}
        </section>
      )}

      {/* ---- COMPANIES / PARTNER PROFILES — its own view ---- */}
      {nav === "companies" && (
        <section className="card anchor" id="companies">
          <div className="sectionhead">
            <span className="sect-icontile"><Icon name="building" size={20} /></span>
            <div>
              <h2>Companies</h2>
              <p className="sub">One profile per company — every requisition, contact and placement, plus Active Partner vs Dormant.</p>
            </div>
          </div>
          <div className="toolbar">
            <input placeholder="Search company…" value={companySearch} onChange={(e) => setCompanySearch(e.target.value)} />
            <div className="viewtoggle" role="tablist" aria-label="Filter companies by partnership">
              <button type="button" className={!partneredOnly ? "active" : ""} onClick={() => setPartneredOnly(false)}>All</button>
              <button type="button" className={partneredOnly ? "active" : ""} onClick={() => setPartneredOnly(true)}>Partnered</button>
            </div>
          </div>
          {partneredOnly ? (
            <p className="summaryline">Partnered companies · {filteredCompanies.length} of {companies.length} — relationship status “Active Partner”, or at least one requisition Booked, Shortlisting, Referred or Placed.</p>
          ) : (
            <p className="summaryline">{companies.length} companies · {partneredCount} partnered</p>
          )}
          <div className="companygrid">
            {filteredCompanies.map((c) => (
              <div key={c._id || c.company} className="companycard" onClick={() => openCompanyDetail(c)}>
                <div className="personhead">
                  <b>{c.company}</b>
                  <span className={connPillClass(c.partnerStatus === "Active Partner" ? "Active Partner" : "Dormant")}>{c.partnerStatus}</span>
                </div>
                <div className="meta">{c.requisitions} requisition(s) · {c.people} contact(s) · {c.placed} placed</div>
                <div className="meta">Last touch: {companyLastTouch(c) ? fmtDate(companyLastTouch(c)) : "—"} · {companyOpenReqs(c)} open · {companyReferrals(c)} referral(s)</div>
                <div className="meta">Contacts: {(c.contacts || []).slice(0, 3).map((p) => p.name).join(", ")}{(c.contacts || []).length > 3 ? ` +${(c.contacts || []).length - 3} more` : ""}</div>
                <button className="linkbtn">Open profile →</button>
              </div>
            ))}
          </div>
          {filteredCompanies.length === 0 && (
            <div className="overview-empty">
              <SpotArt kind="companies" />
              <div>
                <h3>No companies yet</h3>
                <p>Add a requisition or a person first — every company you engage with gets a profile here.</p>
                <button className="btn" onClick={() => openReqForm({ source: "Facebook", status: "New", priority: "Medium", headcount: 1, receivedDate: new Date().toISOString().slice(0, 10) })}>+ Add your first requisition</button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* ---- PEOPLE & CONNECTIONS — its own view ---- */}
      {nav === "people" && (
      <section id="people" className="card anchor">
        <div className="sectionhead">
          <span className="sect-icontile"><Icon name="users" size={20} /></span>
          <div>
            <h2>People &amp; Connections</h2>
            <p className="sub">Every contact person across all companies — find them, connect with them, keep the relationship warm. Click a card to see their full conversation history.</p>
          </div>
          <button className="btn" onClick={() => openPersonForm({ connectionStatus: "To Find" })}>+ Add person</button>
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
              <div className="personcard" key={p._id} onClick={() => openPersonDetail(p)}>
                <div className="personhead">
                  <div>
                    <b>{p.name}</b>
                    <div className="meta">{p.role || "—"} · {p.company}</div>
                  </div>
                  <span className={connPillClass(p.connectionStatus)}>{p.connectionStatus}</span>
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
                  <button className="linkbtn" onClick={() => openPersonForm(p)}>Edit</button>
                  {isAdmin && <button className="linkbtn" onClick={() => remove("people", p._id)}>Delete</button>}
                </div>
              </div>
            );
          })}
        </div>
        {filteredPeople.length === 0 && (
          <div className="overview-empty">
            <SpotArt kind="people" />
            <div>
              <h3>No people match</h3>
              <p>Add a contact person for a company — even before there is a requisition.</p>
              <button className="btn" onClick={() => openPersonForm({ connectionStatus: "To Find" })}>+ Add person</button>
            </div>
          </div>
        )}
      </section>)}

      {/* ---- REQUISITIONS — its own view, New first ---- */}
      {nav === "requisitions" && (
      <section id="requisitions" className="anchor">
        <div className="viewhead">
          <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
            <span className="sect-icontile"><Icon name="briefcase" size={20} /></span>
            <h1>Requisitions</h1>
          </div>
          <button className="btn" onClick={() => openReqForm({ source: "Facebook", status: "New", priority: "Medium", headcount: 1, receivedDate: new Date().toISOString().slice(0, 10) })}>+ New requisition</button>
        </div>
        <div className="stagetabs" role="tablist" aria-label="Filter requisitions by stage">
          {["All", ...STAGES].map((s) => (
            <button key={s} className={stageFilter === s ? "stagetab active" : "stagetab"} onClick={() => setStageFilter(s)}>
              {s !== "All" && <span className="dot" style={{ background: stageColor(s) }} />}
              {s}<span className="count">{stageCounts[s] ?? 0}</span>
            </button>
          ))}
        </div>
        <div className="toolbar reqtoolbar">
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
                      <td>
                        <div className="cellcompany">
                          <span className="cellavatar">{initials(r.company)}</span>
                          <div className="cellmain">
                            <b title={r.company}>{r.company}</b>
                            <div className="meta" title={`${r.role} · ${r.source}${r.location ? ` · ${r.location}` : ""}`}>{r.role} · {r.source}{r.location ? ` · ${r.location}` : ""} · {r.headcount ?? 1} opening{(r.headcount ?? 1) > 1 ? "s" : ""}</div>
                          </div>
                        </div>
                      </td>
                      <td>
                        {contact ? (
                          <div className="cellcompany">
                            <span className="cellavatar round">{initials(contact.name)}</span>
                            <div className="cellmain">
                              <b title={contact.name}>{contact.name}</b>
                              <div className="meta" title={contact.role || contact.connectionStatus}>{contact.role || contact.connectionStatus}</div>
                            </div>
                          </div>
                        ) : (
                          <div style={{ display: "flex", flexDirection: "column", gap: 4, alignItems: "flex-start" }}><span className="nocontact"><span className="dot" style={{ background: "var(--stage-contacting)" }} />— No contact yet</span><button className="linkbtn" onClick={(e) => { e.stopPropagation(); openAddContact(r); }}>+ Add contact person</button></div>
                        )}
                      </td>
                      <td><span className={stagePillClass(r.status)}><span className="dot" style={{ background: stageColor(r.status) }} />{r.status}</span></td>
                      <td>
                        <div className="nextsteplabel">Step {f.current + 1} of 6</div>
                        <div className="nextcell" title={f.allDone ? "Done — referral sent" : f.next.label}>{f.allDone ? "Done — referral sent" : f.next.label}</div>
                        <div className="meta">{daysAgo(r.stageUpdatedAt || r.updatedAt)} day(s) in {r.status}{r.deadline ? ` · due ${fmtDate(r.deadline)}` : ""}</div>
                      </td>
                      <td className="rowactions">
                        {/* One row of actions only — the single next action as the
                            button, plus a small View icon. The old three stacked
                            buttons (View / Add contact / Move) are what made rows
                            ~137px tall. View is also the whole row click, and
                            Add contact / Move both stay in the detail modal too. */}
                        <div className="rowactionbar">
                          {f.next.act === "person" && !f.allDone ? (
                            <button className="btn small move" title="Add contact person for this company" onClick={(e) => { e.stopPropagation(); openAddContact(r); }}>+ Add contact</button>
                          ) : next ? (
                            <button className="btn secondary small move" title={`Move this requisition to ${next}`} onClick={(e) => { e.stopPropagation(); moveStage(r, next); }}>Move to {next} →</button>
                          ) : (
                            <button className="viewbtn" onClick={(e) => { e.stopPropagation(); openDetail(r); }}>View <Icon name="arrow" size={14} /></button>
                          )}
                          <button className="iconbtn" title="View details" aria-label={`View details for ${r.company}`} onClick={(e) => { e.stopPropagation(); openDetail(r); }}><Icon name="arrow" size={16} /></button>
                        </div>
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
                    <b>{r.company}</b><span className={`pill priority ${r.priority === "High" ? "high" : r.priority === "Low" ? "low" : "medium"}`}>{r.priority}</span>
                    <div className="meta">{r.role} · {r.source} · {r.headcount ?? 1} opening{(r.headcount ?? 1) > 1 ? "s" : ""}</div>
                    <div className="meta">{r.location || ""} · Received {fmtDate(r.receivedDate)}</div>
                    <div className="meta">Step {f.current + 1} of 6 · {FLOW_STEPS[f.current].title}</div>
                    <div className="meta">{daysAgo(r.stageUpdatedAt || r.updatedAt)} day(s) in {r.status}{r.assignedTo ? ` · ${r.assignedTo}` : ""}{r.deadline ? ` · due ${fmtDate(r.deadline)}` : ""}</div>
                    {(r.tags || []).map((t) => <span className="tag" key={t}>{t}</span>)}
                    <div className="meta"><b>Next: {f.allDone ? "Done — referral sent" : f.next.label}</b></div>
                    {f.next.act === "person" && !f.allDone && (
                      <div className="nextaction">
                        <b>Next: Find who to contact at this company.</b>
                        <button className="btn small" onClick={(e) => { e.stopPropagation(); openAddContact(r); }}>+ Add contact person</button>
                      </div>
                    )}
                    {next && (
                      <button className="btn small move" onClick={(e) => { e.stopPropagation(); moveStage(r, next); }}>
                        Move to {next} →
                      </button>
                    )}
                    <div className="meta">{next ? NEXT_STAGE_MEANING[r.status] : "Closed — finished."}</div>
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
                  <div><b>{r.company} — {r.role}</b><div className="meta">{r.source} · {r.headcount ?? 1} opening{(r.headcount ?? 1) > 1 ? "s" : ""} · Received {fmtDate(r.receivedDate)} · Step {f.current + 1} of 6 — {f.allDone ? "Done" : f.next.label}</div></div>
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
                <SpotArt kind="requisitions" />
                <h3>No requisitions yet</h3>
                <p>Add your first one — where did it come from, who&apos;s the contact, what role do they need filled?</p>
                <button className="btn" onClick={() => openReqForm({ source: "Facebook", status: "New", priority: "Medium", headcount: 1, receivedDate: new Date().toISOString().slice(0, 10) })}>+ Add requisition</button>
              </>
            ) : (
              <>
                <SpotArt kind="search" />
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
          <span className="sect-icontile"><Icon name="person" size={20} /></span>
          <div>
            <h2>Candidates</h2>
            <p className="sub">Shortlist candidates for a requisition and track them to referral and placement. Open a requisition to see which candidates match its skills.</p>
          </div>
          <button className="btn" onClick={() => openCandForm({ status: "Shortlisted" })}>+ Add candidate</button>
        </div>
        <div className="toolbar">
          <input placeholder="Search name, role, skill or email…" value={candSearch} onChange={(e) => setCandSearch(e.target.value)} />
          <select value={candStatus} onChange={(e) => setCandStatus(e.target.value)}><option value="">All statuses</option>{CAND_STATUSES.map((s) => <option key={s}>{s}</option>)}</select>
        </div>
        <div className="recordswrap">
          <table className="recordstable">
            <thead><tr><th>Name</th><th>Role / Skills</th><th>Experience</th><th>Contact</th><th>Status</th><th>Requisition</th><th></th></tr></thead>
            <tbody>
              {filteredCands.map((c) => (
                <tr key={c._id}>
                  <td><b>{c.name}</b></td>
                  <td>{c.role || "—"}<br />{(c.skills || []).map((s) => <span className="tag" key={s}>{s}</span>)}</td>
                  <td>{c.experienceYears != null ? `${c.experienceYears} yrs` : "—"}</td>
                  <td>{c.email && <><a href={`mailto:${c.email}`}>{c.email}</a><br /></>}{c.phone && <a href={`tel:${c.phone}`}>{c.phone}</a>}{c.resumeLink && <><br /><a href={c.resumeLink} target="_blank" rel="noreferrer">Resume / LinkedIn</a></>}</td>
                  <td><span className={candPillClass(c.status)}>{c.status}</span></td>
                  <td>{c.requisitionId && reqById[c.requisitionId] ? `${reqById[c.requisitionId].company} · ${reqById[c.requisitionId].role}` : "—"}</td>
                  <td><button className="linkbtn" onClick={() => openCandForm({ ...c, skillsText: (c.skills || []).join(", ") })}>Edit</button> {isAdmin && <button className="linkbtn" onClick={() => remove("candidates", c._id)}>Delete</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {filteredCands.length === 0 && (
          <div className="overview-empty">
            <SpotArt kind="candidates" />
            <div>
              <h3>No candidates yet</h3>
              <p>Shortlist a candidate for a requisition and they will show up here, on the way to referral and placement.</p>
              <button className="btn" onClick={() => openCandForm({ status: "Shortlisted" })}>+ Add candidate</button>
            </div>
          </div>
        )}
      </section>)}
        </>
      )}

      {/* Requisition form */}
      {reqForm && (
        <div className="modal-back" onClick={closeTopModal}>
          <div className="modal form-modal" onClick={(e) => e.stopPropagation()}>
            <h2>{reqForm._id ? "Edit requisition" : "New requisition"}</h2>
            <p className="meta">Step 1 of 6 — collect the requisition. After saving, the dashboard will tell you the next step: find who to contact at this company.</p>
            <form id="req-form" onSubmit={saveReq}>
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
            </form>
            <div className="actions"><button type="button" className="btn secondary" onClick={closeTopModal}>Cancel</button><button className="btn" type="submit" form="req-form">Save requisition</button></div>
            {formError && reqForm && <p className="formerror" role="alert">{formError}</p>}
          </div>
        </div>
      )}

      {/* Person form */}
      {personForm && (
        <div className="modal-back" onClick={closeTopModal}>
          <div className="modal form-modal" onClick={(e) => e.stopPropagation()}>
            <h2>{personForm._id ? "Edit person" : "Add person / contact"}</h2>
            <form id="person-form" onSubmit={savePerson}>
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
            </form>
            <div className="actions"><button type="button" className="btn secondary" onClick={closeTopModal}>Cancel</button><button className="btn" type="submit" form="person-form">Save person</button></div>
            {formError && personForm && <p className="formerror" role="alert">{formError}</p>}
          </div>
        </div>
      )}

      {/* Candidate form */}
      {candForm && (
        <div className="modal-back" onClick={closeTopModal}>
          <div className="modal form-modal" onClick={(e) => e.stopPropagation()}>
            <h2>{candForm._id ? "Edit candidate" : "Add candidate"}</h2>
            <form id="cand-form" onSubmit={saveCand}>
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
            </form>
            <div className="actions"><button type="button" className="btn secondary" onClick={closeTopModal}>Cancel</button><button className="btn" type="submit" form="cand-form">Save candidate</button></div>
            {formError && candForm && <p className="formerror" role="alert">{formError}</p>}
          </div>
        </div>
      )}

      {/* Communication note form (add / edit) */}
      {tpForm && (
        <div className="modal-back" onClick={closeTopModal}>
          <div className="modal form-modal" onClick={(e) => e.stopPropagation()}>
            <h2>{tpForm._id ? "Edit communication note" : "Log a conversation"}</h2>
            <p className="meta">Who did you talk to, what did they say, what happens next? This becomes the conversation timeline for the person and the requisition.</p>
            <form id="touch-form" onSubmit={saveTouchpoint}>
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
            </form>
            <div className="actions"><button type="button" className="btn secondary" onClick={closeTopModal}>Cancel</button><button className="btn" type="submit" form="touch-form">Save note</button></div>
            {formError && tpForm && <p className="formerror" role="alert">{formError}</p>}
          </div>
        </div>
      )}

      {/* Add user form (Admin only) */}
      {userForm && (
        <div className="modal-back" onClick={closeTopModal}>
          <div className="modal form-modal" onClick={(e) => e.stopPropagation()}>
            <h2>Add user</h2>
            <p className="meta">The new user signs in with this email and password. Only an Admin can add users.</p>
            <form id="user-form" onSubmit={saveUser}>
              <label>Name *</label><input required value={userForm.name} onChange={(e) => setUserForm({ ...userForm, name: e.target.value })} />
              <label>Email *</label><input required type="email" value={userForm.email} onChange={(e) => setUserForm({ ...userForm, email: e.target.value })} />
              <label>Password (at least 8 characters) *</label><input required type="password" value={userForm.password} onChange={(e) => setUserForm({ ...userForm, password: e.target.value })} minLength={8} />
              <label>Role</label><select value={userForm.role} onChange={(e) => setUserForm({ ...userForm, role: e.target.value })}><option>Member</option><option>Admin</option></select>
            </form>
            <div className="actions"><button type="button" className="btn secondary" onClick={closeTopModal}>Cancel</button><button className="btn" type="submit" form="user-form">Create user</button></div>
            {formError && userForm && <p className="formerror" role="alert">{formError}</p>}
          </div>
        </div>
      )}

      {/* Requisition detail — visual icon layout, organized sections */}
      {detail && (() => {
        // Contacts for this requisition: the API already returns people
        // linked directly AND people of the same company (auto-attach);
        // fall back to the local company match while it loads.
        const contacts = detailPeople.length > 0 ? detailPeople : reqFlow(detail).contacts;
        return (
        <div className="modal-back" onClick={() => setDetail(null)}>
          <div className="modal modalwide" onClick={(e) => e.stopPropagation()}>
            <RequisitionDetailView
              item={detail}
              people={contacts}
              touchpoints={detailTouch}
              shortlisted={detailCands}
              allCandidates={candidates}
              personById={personById}
              nextStage={nextStageOf(detail.status)}
              onClose={() => setDetail(null)}
              onAddPerson={() => openPersonForm({ company: detail.company, requisitionId: detail._id, connectionStatus: "To Contact" })}
              onOpenPerson={openPersonDetail}
              onNextStep={() => doNextStep(detail)}
              onMoveStage={(s) => moveStage(detail, s)}
              onEditTouchpoint={(t) => openTpForm({ _id: t._id, type: t.type, date: (t.date || "").slice(0, 10), notes: t.notes || "", outcome: t.outcome || "", nextStep: t.nextStep || "", replyStatus: t.replyStatus || "Waiting for reply", nextFollowUpDate: (t.nextFollowUpDate || "").slice(0, 10), personId: t.personId || "", requisitionId: t.requisitionId || "" })}
              onDeleteTouchpoint={isAdmin ? (id) => remove("touchpoints", id) : undefined}
              onLogConversation={() => openTpForm({ type: "WhatsApp", date: new Date().toISOString().slice(0, 10), notes: "", outcome: "", nextStep: "", replyStatus: "Waiting for reply", nextFollowUpDate: "", personId: contacts[0]?._id || "", requisitionId: detail._id })}
              onShortlist={async (c) => { await api(`/api/candidates/${c._id}`, { method: "PUT", body: JSON.stringify({ requisitionId: detail._id, status: "Shortlisted" }) }); load(); openDetail(detail); }}
              onEditCandidate={(c) => openCandForm({ ...c, skillsText: (c.skills || []).join(", ") })}
              onAddCandidate={() => openCandForm({ status: "Shortlisted", requisitionId: detail._id })}
              onEditReq={() => openReqForm({ ...detail, skillsText: (detail.skills || []).join(", "), tagsText: (detail.tags || []).join(", ") })}
              onDeleteReq={isAdmin ? () => remove("requisitions", detail._id) : undefined}
            />
          </div>
        </div>
        );
      })()}

      {/* Person detail — full communication history */}
      {personDetail && (
        <div className="modal-back" onClick={() => setPersonDetail(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>{personDetail.name}</h2>
            <p className="meta">{personDetail.role || ""} · {personDetail.company} · <span className={connPillClass(personDetail.connectionStatus)}>{personDetail.connectionStatus}</span></p>
            <div className="contactbtns">
              {personDetail.email && <a className="cbtn" href={`mailto:${personDetail.email}`}>Email</a>}
              {personDetail.phone && <a className="cbtn" href={`tel:${personDetail.phone}`}>Call</a>}
              {personDetail.whatsapp && <a className="cbtn" href={waLink(personDetail.whatsapp)} target="_blank" rel="noreferrer">WhatsApp</a>}
              {personDetail.linkedin && <a className="cbtn" href={personDetail.linkedin.startsWith("http") ? personDetail.linkedin : `https://${personDetail.linkedin}`} target="_blank" rel="noreferrer">LinkedIn</a>}
            </div>
            {personDetail.notes && <p style={{ marginTop: 8 }}>{personDetail.notes}</p>}
            <h3 style={{ marginTop: 16 }}>Requisitions at {personDetail.company}</h3>
            {personDetailReqs.length === 0 && <p className="meta">No requisitions linked to this person/company yet.</p>}
            {personDetailReqs.map((r) => (
              <div key={r._id} className="listrow" style={{ marginBottom: 8, cursor: "pointer" }} onClick={() => openDetail(r)}>
                <div><b>{r.company} — {r.role}</b><div className="meta">Step {reqFlow(r).current + 1} of 6 · {reqFlow(r).allDone ? "Done" : reqFlow(r).next.label}</div></div>
                <span className="pill status">{r.status}</span>
              </div>
            ))}
            <h3 style={{ marginTop: 16 }}>Conversation history</h3>
            {personDetailTouch.length === 0 && <p className="meta">No conversations with this person yet. Log the first one below.</p>}
            <ul className="timeline">
              {personDetailTouch.map((t) => (
                <li key={t._id}>
                  <b>{t.type}</b> · {fmtDate(t.date)}
                  <span className={`pill reply ${t.replyStatus === "Replied" ? "low" : "high"}`}>{t.replyStatus || "Waiting for reply"}</span>
                  {t.notes && <div>{t.notes}</div>}
                  {t.outcome && <div style={{ fontSize: 13 }}>They said / promised: {t.outcome}</div>}
                  {t.nextStep && <div style={{ fontSize: 13, color: "var(--brand)", fontWeight: 600 }}>Next step: {t.nextStep}</div>}
                  <div className="meta">Next follow-up: {fmtDate(t.nextFollowUpDate)}</div>
                </li>
              ))}
            </ul>
            <button className="btn small" onClick={() => openTpForm({ type: "WhatsApp", date: new Date().toISOString().slice(0, 10), notes: "", outcome: "", nextStep: "", replyStatus: "Waiting for reply", nextFollowUpDate: "", personId: personDetail._id, requisitionId: personDetail.requisitionId || "" })}>+ Log a conversation</button>
            <div className="actions">
              <button className="btn secondary" onClick={() => openPersonForm(personDetail)}>Edit person</button>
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
            <p className="meta">
              <span className={connPillClass(companyDetail.partnerStatus === "Active Partner" ? "Active Partner" : "Dormant")}>{companyDetail.partnerStatus}</span>{" "}
              {companyDetail.requisitions} requisition(s) · {companyDetail.people} contact(s) · {companyDetail.placed} placed
              {companyDetail.latestActivity ? ` · Last activity ${fmtDate(companyDetail.latestActivity)}` : ""}
            </p>
            {isAdmin ? (
              <div style={{ marginTop: 8 }}>
                <label htmlFor="rel-status">Relationship status</label>
                <select id="rel-status" value={relStatus} disabled={relSaving || !companyDetail._id} onChange={(e) => saveRelationship(e.target.value)}>
                  {RELATIONSHIP_STATUSES.map((s) => <option key={s}>{s}</option>)}
                </select>
                {relSaving && <span className="meta">Saving…</span>}
                {relError && <p className="formerror" role="alert">{relError}</p>}
              </div>
            ) : (
              <p className="meta">Relationship status: {companyDetail.relationshipStatus || "New"}</p>
            )}
            <h3>Requisitions</h3>
            {(companyDetail.requisitionList || []).length === 0 && <p className="meta">No requisitions for this company yet.</p>}
            {(companyDetail.requisitionList || []).map((r) => (
              <div key={r._id} className="listrow" style={{ marginBottom: 8, cursor: "pointer" }} onClick={() => openDetail(r)}>
                <div><b>{r.role}</b><div className="meta">{r.source} · Step {reqFlow(r).current + 1} of 6 · {reqFlow(r).allDone ? "Done" : reqFlow(r).next.label}</div></div>
                <span className="pill status">{r.status}</span>
              </div>
            ))}
            <h3 style={{ marginTop: 16 }}>Contacts</h3>
            {(companyDetail.contacts || []).map((p) => (
              <div key={p._id} className="contactrow">
                <b>{p.name}</b> · {p.role || ""} · <span className={connPillClass(p.connectionStatus)}>{p.connectionStatus}</span>
                {p.email && <> · <a href={`mailto:${p.email}`}>{p.email}</a></>}
                {p.whatsapp && <> · <a href={waLink(p.whatsapp)} target="_blank" rel="noreferrer">WhatsApp</a></>}
              </div>
            ))}
            <h3 style={{ marginTop: 16 }}>Placement history</h3>
            <p className="meta">{companyDetail.placed} candidate(s) placed at this company. Referrals and placements for this company also show in Reports.</p>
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
              <div style={{ marginTop: 8 }}>
                <p><b>{importPreview.length} row(s) ready to import.</b> First row: {Object.entries(importPreview[0]).slice(0, 4).map(([k, v]) => `${k}: ${v}`).join(" · ")}</p>
                <button className="btn" onClick={runImport}>Import {importPreview.length} row(s)</button>
              </div>
            )}
            {importResult && <p style={{ marginTop: 8 }}>{importResult}</p>}
            <div className="actions"><button className="btn secondary" onClick={() => setImportOpen(false)}>Close</button></div>
          </div>
        </div>
      )}
      </div>
      </div>
    </div>
  );
}
