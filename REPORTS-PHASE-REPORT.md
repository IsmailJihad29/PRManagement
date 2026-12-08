# Reports Phase — Completion Report

**Branch:** `reports-phase` (from `phase1-auth-foundation` HEAD `e51f8c0`)
**Date:** 2026-12-08
**Status:** Implemented, tested, smoke-verified — NOT merged, NOT pushed, NOT deployed.
**Ships together with Phase 1 after user review — do NOT merge separately.**

## What the user asked for (Banglish, translated)

The core flow already works (requisition → contact → book → shortlist → refer) — do not change it. What was needed:

1. Daily / weekly / monthly reports answering "what did I do today?" — people talked to, requisitions in, booked, resumes shortlisted.
2. A clean, organized Reports UI (the old one was messy/scattered) with filters — period daily/weekly/monthly + by company, person, source, channel, stage, outcome.
3. Download/export to real Excel (.xlsx, also opens in Google Sheets) to send.
4. A partnered-companies list — companies that became partners (booked / HR connected).

Paused (not built): global search, Quick Add, notifications/inbox, import overhaul, Today rebuild, submission workflow UI, interview/offer/hire UI, any change to the core flow. Illustrations are allowed (lightweight SVG, dark + violet); animations are not needed — the UI is static.

## What changed

### New — reporting engine (`lib/reports/`)

- `periods.ts` — period resolution in Asia/Dhaka first, then UTC. Periods: today, yesterday, this week, last week, this month, last month, custom range. Week = Sunday 00:00 through Saturday 23:59:59.999 Dhaka. "This week" and "this month" are full calendar periods (not to-date): a task due later in the month counts as due in this-month. Pure functions with an injectable `now` so tests pin the clock.
- `filters.ts` — one shared, zod-validated filter model used by the reports UI, drill-down, and exports: company, person, source, channel, stage, outcome, replyStatus, priority, candidateSubmissionStatus, period. Builds the Mongo match per collection (touchpoint / requisition / activity / submission / task) from the same filter.
- `metrics.ts` — frozen metric definitions (see "Metric definitions" below). KPI computation, trend buckets (day-by-day for weekly, week-by-week for monthly), cohort conversion.
- `drilldown.ts` — every KPI / chart segment resolves to the exact underlying records with the same filters preserved (`?drilldown=<metric>`).
- `exportData.ts` — the same filtered query the UI uses, shaped for export (Summary / Activities / Requisitions / Candidate Referrals / Follow-ups & Tasks / Companies & People).

### New — Excel export (`lib/export/`)

- `excel.ts` — real `.xlsx` via exceljs 4.4.0. Sheets: Summary (title, period, date basis, timezone Asia/Dhaka, generatedAt, filters, top KPIs, metric definitions note), Activities, Requisitions, Candidate Referrals, Follow-ups & Tasks, Companies & People. Real Excel date/time and numeric cells (never ambiguous date strings), frozen header rows, auto-filters, sensible column widths, stable record IDs, full notes (never silently truncated), formula-injection escaping (values starting with `=`, `+`, `-`, `@`, tab/CR are stored as literal text). CSV is secondary (existing escape helper).

### Rewritten — `app/api/reports/route.ts`

Accepts period + all filters + pagination. Returns KPIs + trend + drill-down records. JSON reports for any signed-in user; exports are Admin-only (Phase 1 rule) and log `export.generated`. `/api/stats` untouched.

### Rewritten — Reports view (`components/Dashboard.tsx`, Reports view only)

Clean organized layout: report selector (Daily / Weekly / Monthly / Company Relationship / Follow-up / Custom) at top, period picker + filter bar with removable chips + Clear all, KPI cards in a tidy grid (every card drills down), one trend section, one records table below (drill-down results) with pagination. Export buttons (Excel / CSV) next to the filters. Loading and empty states ("No conversations in this period yet"). Three lightweight inline SVG empty-state illustrations (conversations, records, filters) in the existing dark + violet style; no animations. Old scattered sections deleted (funnel, by-source/by-stage bars, last-6-months, placements-by-company table, recent-activity list). No other view was redesigned.

### Partnered companies (Companies view + `app/api/companies/route.ts`)

- `GET /api/companies?partnered=true` lists partners: `relationshipStatus` "Active Partner" OR ≥1 requisition in Booked / Shortlisting / Referred / Placed.
- Companies view gains an All / Partnered toggle. Each partnered card shows company, HR contacts (name/role/channel), last touch date, open requisitions, referrals, relationship status.
- Admin-only control in the company detail modal sets `relationshipStatus` (field already existed in the Company model from Phase 1). Non-partnered companies stay visible in the normal list.

### Small model change — `lib/models.ts`, `lib/types.ts`, `lib/validation.ts`

- Touchpoint gains optional `direction` (Outbound / Inbound, no default). Touchpoints recorded before this field existed have no direction; reports count those legacy touchpoints as outreach attempts. Never backfill a direction.

### Demo data — `scripts/seed-demo-data.mjs` (staging only, never production)

The Phase 0 backup (12 requisitions / 1 touchpoint) cannot meaningfully verify weekly/monthly reports, so the script adds clearly-fake `[DEMO]` data across the last 35 days on top of the backup seed: 15 touchpoints (channels/outcomes), 4 stage-change events, 4 candidates + 4 submissions (incl. shortlisted/referred), 4 tasks, 2 requisitions, 1 demo person. Idempotent; exports `demoExpectations(now)` with the exact expected KPI numbers per period. One formula-injection test touchpoint has notes literally starting `=2+2` (dated day-30).

### Staging seed fidelity — `scripts/staging-db.mjs`

`normalizeDoc` now also casts reference fields (personId, requisitionId, companyId, …) from 24-hex strings to ObjectId — the live API serialises every ObjectId as a string, but production stores ObjectIds, and a string id and an ObjectId id are two different values in `distinct()`/joins. One deliberate exception: `Activity.entityId` is NOT cast here — the old app stored it as a plain String in production, and the migration is the step that casts it (see below).

### Migration fix — `scripts/migrate-phase1.mjs` (amends Phase 1, before it ships)

The legacy `Activity.entityId` is a String in production, so a stage-change event's entityId could not join to its requisition (a string never equals an ObjectId in a `$in` match) — cohort conversion would have missed every legacy booking. The migration's activity step now casts a 24-hex string entityId to ObjectId and, for `requisition.stage_changed` events, sets `relatedIds.requisitionId`. New report counters: `activityIdsNormalized`, `activityRelatedIdsSet`. Idempotent (second apply reports 0 for both). `PHASE1-REPORT.md` §migration should be updated to mention the two new counters when Phase 1 is reviewed.

### Smoke script — `scripts/smoke-reports.mjs`

Boots the production build (`npm run build` + `next start`, never `next dev`), logs in as a staging Admin, checks daily/weekly/monthly KPIs against `demoExpectations()`, drills down on KPIs and verifies record IDs, downloads the .xlsx and reads it back, verifies `export.generated` was logged, verifies backup records intact (12 requisitions, 3 people, 1 touchpoint). Two fixes made while debugging this run (see "Smoke debugging" below): the server is spawned via the Next binary directly (not `npm run start`), and the readiness probe has a per-attempt timeout.

## Metric definitions (frozen)

Date basis per metric: conversations → Touchpoint.occurredAt; requisitions collected → Requisition.collectedAt/createdAt; stage entries → stage-change Activity event occurredAt; referrals → CandidateSubmission.referredAt; hires → hireDate; follow-ups → Task.dueAt/completedAt.

- Outreach attempts = outbound touchpoints (missing direction counts as an attempt — legacy). Meaningful conversations = outcomes Connected / Interested / Asked to send CVs / Meeting booked only.
- Unique people/companies contacted = distinct IDs among touchpoints in the period.
- Stage movements = count entering a stage in the period, from events — never current-stage counts. Legacy events without `before`/`after` are resolved by parsing the action text ("Moved to \<Stage>") and the details string, validated against the stage list.
- Referrals = distinct submissions, distinct candidates, and distinct requisitions counted separately. Shortlisted = submissions created in the period with status Shortlisted / CV Sent / Interview / Offer / Hired.
- Cohort conversion is computed only from the period's own cohort (requisitions collected in the period) and is null (not 0) when the cohort is empty. Never divide unrelated period counts.
- Every report shows period, timezone (Asia/Dhaka), generation time, and active filters.

## Verification

### Unit + integration tests (vitest) — 80/80 pass, 7 files

- `npx tsc --noEmit` clean.
- `npm test`: **80/80 pass** (7 files). Reports tests: 38 (period boundaries incl. Dhaka midnight, Sunday week start, month/year ends; attempts vs meaningful conversations; stage movement from events not current stage; follow-up due vs overdue; filter correctness; drill-down returns exactly the KPI's records; legacy stage events without before/after). Export tests: 4 (rows match the filtered query, dates are real Excel dates, formula escaping, metadata present). Migration tests: 3 (incl. new assertions that legacy string entityIds are cast to ObjectId and stage events get `relatedIds.requisitionId`; second apply is a no-op).
- `npm run build` passes. `npm run lint` passes (1 pre-existing warning in `RequisitionDetailView.tsx:108`, out of scope).

### Smoke — `node scripts/smoke-reports.mjs`

**115/115 checks passed** (run 2026-12-08 ~18:27 +06, ~55s wall time). Run on Tue 2026-12-08, Dhaka; `demoExpectations()` is authoritative for other run dates.

- Restore: seeded counts match the Phase 0 backup exactly (12 requisitions, 3 people, 1 touchpoint, 0 candidates, 0 tasks, 5 activities).
- Migration: apply exits 0; second apply changes nothing (idempotent).
- Demo seed: totals are backup + demo inserts (14 requisitions, 4 people, 16 touchpoints, 4 candidates, 4 tasks).
- Build: `npm run build` exits 0. Production server starts on the staging DB and responds.
- Auth: unauthenticated report → 401; first Admin created (201); wrong password → 401; correct login → 200; Admin creates a Member (201).
- KPIs — all periods match `demoExpectations()` exactly (14 KPIs incl. shortlisted + stage movements). Key values, today / yesterday / this-week / last-week / this-month:
  - outreachAttempts 3 / 1 / 7 / 5 / 12; meaningfulConversations 2 / 2 / 5 / 5 / 10; uniquePeopleContacted 3 / 2 / 3 / 3 / 3; uniqueCompaniesContacted 3 / 2 / 3 / 3 / 3; requisitionsCollected 1 / 0 / 1 / 13 / 13; referralsSent 0 / 0 / 1 / 1 / 2; shortlisted 0 / 0 / 1 / 2 / 3; distinctCandidatesReferred 0 / 0 / 1 / 1 / 2; interviews 0 / 1 / 1 / 0 / 1; hires 0 / 0 / 0 / 1 / 1; followUpsDue 1 / 0 / 1 / 1 / 3; followUpsOverdue 1 / 1 / 1 / 0 / 0; followUpsCompleted 0 / 1 / 1 / 0 / 1; stageMovements {} / {Contacting: 2, Booked: 1} / {Contacting: 3, Booked: 1} / {Booked: 2} / {Contacting: 3, Booked: 2}.
  - Cohort conversion (this-month): cohort 13, booked 2, referred 0, placed 0, bookedPct 15. Today: cohort 1, booked 0. Yesterday: empty cohort → nulls (not 0).
- Drill-down: outreachAttempts this-week total == KPI (7); stageMovements:Booked this-month total == KPI (2); shortlisted this-month total == KPI (3). Company filter (Strativ) narrows outreachAttempts (2 ≤ 7).
- Excel: Admin download 200 with xlsx content-type; all 6 sheets present; Summary mentions Asia/Dhaka; Activities rows == this-month touchpoints (14); the `=2+2` note is stored as literal text (`'=2+2 demo formula test`). CSV download 200. Member xlsx → 403. `export.generated` logged (3 found).
- Partnered: `?partnered=true` lists partners incl. ReachSavvy + Strativ (CSI Smart Tech, ReachSavvy Solutions Limited, Strativ AB).
- Records intact: all 12 backup requisitions and all 3 backup people still exist.

## Smoke debugging (what went wrong, what was fixed)

1. **First smoke run: 112/115 passed.** Three failures, all traced to two root causes, both fixed:
   - *uniquePeopleContacted this-week / this-month* and *cohort booked this-month (1, expected 2)*: the staging seed left reference fields as strings (the backup JSON serialises ObjectIds as strings). `distinct("personId")` counted the backup touchpoint's string personId separately from the same person's ObjectId, and the cohort `$in` join missed the legacy stage events whose `entityId` was a string. Fixed by the `normalizeDoc` cast (seed) and the entityId cast + `relatedIds` backfill (migration).
   - *followUpsDue this-month (3, expected 2)*: the backend treats "this month" as the full calendar month (Dec 1–31), so the demo task due Dec 18 counts; the demo script had assumed month-to-date. The backend's full-calendar semantics were kept (they are the documented contract and match how a user plans a month); the demo expectations were corrected to 3.
2. **Second smoke run: server never became ready.** Root cause: the first run's `next-server` (PID 6690, started 11:55) was orphaned — the smoke script spawned it via `npm run start` and its cleanup killed only the npm wrapper. The orphan held port 3102 with a dead staging DB, so the new server could not bind and the readiness probe (which had no per-attempt timeout) hung on the dead server's buffered MongoDB calls for ~25 minutes. Fixed: spawn the Next binary directly, fail fast if the port is already held, per-attempt 5s probe timeout, and SIGKILL fallback in cleanup. The stale process was killed manually before re-running.

## What remains incomplete / deferred

- **No browser visual check of the redesigned Reports UI was possible** (no live-browser access in this environment). `tsc` is clean and the layout follows the existing design system, but the UI should be eyeballed on the live preview after deployment.
- **"Shortlisted" has no dedicated KPI field in the original backend contract** — it was added as a first-class KPI during integration (the Dashboard had derived it from `stageMovements.Shortlisting`, which is wrong).
- The full end-to-end HTTP smoke test caveat from Phase 1 still applies in spirit: the production build was verified on this VM via the smoke script, but a real deployment is the final verification.
- Paused items were not built (see scope above).

## Rollout notes

- Ships together with Phase 1 after user review — **do NOT merge separately**. Branch `reports-phase` sits on Phase 1 HEAD `e51f8c0`; merging it also ships the unapproved compact-rows commit `352e9cd` underneath (the user's compact-rows decision is still open).
- Rollout is the Phase 1 rollout (see `PHASE1-REPORT.md` §8) plus: after migration, verify the Reports view and one Excel download on the live app; create the first Admin at `/setup` before anyone else signs in.
- No new env vars (`MONGODB_URI` only). No default passwords. No production data was touched; all work was against local staging (`mongodb-memory-server` seeded from `~/workspace/backups/2026-12-08-phase0/`).
- `exceljs` 4.4.0 added as a dependency (`package.json` / `package-lock.json`).
