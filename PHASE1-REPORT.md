# Phase 1 Completion Report — Security & Data Foundation

- **Branch:** `phase1-auth-foundation` (created from `352e9cd`, the compact-rows commit — that pending decision was NOT pushed and is NOT part of this phase)
- **Status:** complete. Build passes, lint passes, 38/38 unit+migration tests pass, 37/37 smoke checks pass.
- **Never pushed, never deployed.** No production data was touched; all work ran against a local in-memory staging MongoDB seeded from the verified Phase 0 backup.
- **Date:** 2026-12-08

## 1. What changed

### Authentication (new)
- `lib/auth.ts` — bcryptjs password hashing (12 rounds), sessions (random 32-byte token, only its SHA-256 hash stored, 7-day expiry), `getAuth` (validates token + expiry + `isActive`), HttpOnly + SameSite=Lax cookie (Secure in production), per-IP login rate limit (5 failed attempts / 15 min → 429; code comments note the per-server-instance limitation).
- `lib/constants.ts` — edge-safe session constants (cookie name, TTL). Exists because `middleware.ts` runs on the Edge runtime and cannot import Mongoose through `lib/auth.ts` (build failed on this; the constants split fixed it).
- `middleware.ts` — pages without a session cookie redirect to `/login`; `/api/*` without a cookie returns 401 JSON; `/login`, `/setup`, `/api/auth/*` public. Every API route also validates the session in its handler (middleware cannot reach the DB).
- `app/login/page.tsx`, `app/setup/page.tsx` — sign-in page (redirects to `/` if already signed in; links to `/setup` when no users exist) and one-time first-Admin setup (works only while zero users exist, 409 afterwards). **No default password exists anywhere.**
- `app/api/auth/login|logout|me|setup|users|users/[id]/route.ts` — login (generic "Email or password is incorrect" for both wrong email and wrong password; logs `auth.login`), logout, current-user, setup status + first-Admin creation, Admin-only user list/create/patch/delete. List never includes `passwordHash`. Admins cannot change/deactivate themselves. DELETE deactivates and ends sessions — never hard-deletes.
- `app/globals.css` — `.authwrap` / `.authcard` / `.fieldlabel` / `.formerror` styles for the auth pages (existing dark theme, violet accent — design unchanged).

### Data models (`lib/models.ts`, rewritten)
- **New:** `User` (name, email unique + lowercase, `passwordHash` with `select: false`, role Admin/Member, `isActive`, `lastLoginAt`); `Session` (userId, `tokenHash` unique, `expiresAt` with TTL index, userAgent, ip); `Company` (name, `normalizedName` unique index, website, industry, location, source, `relationshipStatus` New/Active Partner/Dormant/Not a fit, ownerId, notes, `archivedAt`); `CandidateSubmission` (candidateId + requisitionId compound unique index, matchScore, matchRationale, matchMethod, status Matched/Shortlisted/CV Sent/Interview/Offer/Hired/Rejected/Withdrawn/On Hold, referredAt, interviewEvents[], offerDate, hireDate, resultReason).
- **Structured Activity:** `action` (human summary, kept for the dashboard feed) + `eventType` enum, `entityId` ObjectId, `relatedIds` subdocument, `actorId`, `actorName`, `occurredAt`, `before`/`after` snapshots, `metadata`, `requestId` (sparse unique index, idempotency — duplicates skipped). `logActivity()` returns the event or null; failures go to the server console with `console.error` (no longer swallowed silently).
- **Soft delete:** `archivedAt` (default null) on Requisition, Person, Touchpoint, Candidate, Task, Company, CandidateSubmission. `notArchivedFilter()` matches legacy docs where the field is missing.
- **Requisition:** `companyId`, `primaryPersonId`, `relatedPersonIds`, `closeReason`, `salaryMin`/`salaryMax`, `collectedAt`, `ownerId`; `status` enum now includes **"Placed"** (Closed = non-placement terminal outcome); `company` string kept during transition, deprecated as a key.
- **Person:** `companyId`, `preferredChannel`, `lastContactedAt`, `nextFollowUpAt`, `ownerId`.
- **Touchpoint:** `companyId`, `occurredAt` (the real interaction time, distinct from `createdAt`), `ownerId`; type enum extended with LinkedIn, Visit, Other.
- **Task:** `status` enum (Open/In Progress/Done) + `completedAt` + `touchpointId`; legacy `done` boolean kept in sync via pre-save hook and explicitly in the PUT route (`findByIdAndUpdate` bypasses hooks).
- **Indexes** (audit §C7): Company.normalizedName unique, Person.companyId/email, Requisition.companyId/status/createdAt (+ companyId+status compound), Touchpoint.personId/companyId/occurredAt, Submission pair unique + status, Task.dueAt/status, Activity entity/occurredAt/eventType/requestId.

### Company helpers + safe auto-attach
- `lib/company.ts` — `normalizeCompanyName` (lowercase, trim, punctuation collapsed to single spaces), `findNearDuplicateCompanies` (same first word + Levenshtein ≤ 3; warnings only, never silently merge), `findOrCreateCompany` (resolve by normalizedName, create on first use, log `company.created`), `resolveCompanyForRecord`.
- `lib/autoAttach.ts` (rewritten) — companyId-first matching, normalised-name fallback. Exactly one eligible contact → attach and log `person.attached` with actor. Several → attach nothing, return candidates so the UI can ask. None → leave unassigned. Dormant contacts never attached automatically. Import now runs auto-attach too (it previously did not).

### Validation + HTTP hardening
- `lib/validation.ts` — zod schemas for all POST/PUT bodies (max string lengths, email format, enum checks, salaryMin ≤ salaryMax via `superRefine`; unknown keys stripped by default so clients cannot smuggle `createdAt` / `stageUpdatedAt` / `passwordHash` / `role` / `archivedAt` through). `stripProtectedFields()` as defence in depth. `escapeRegex` / `safeSearchRegex` fix the ReDoS surface.
- `lib/http.ts` — generic 500s (real errors go to server console only); Mongoose ValidationError → safe 400, CastError → 400, duplicate key → 409. `csvEscape` protects CSV export against formula injection (=, +, -, @, tab/CR prefix). One shared follow-up definition: "due" = [start of today, now+24h), overdue excluded (`isFollowUpDue` / `isFollowUpOverdue`).
- Close-reason rule enforced in the requisition PUT route (needs the stored record): closing requires a reason unless the record already has one.

### API routes (all rewritten; 27 files)
- **Guards:** Admin-only: archive/delete, restore, import, CSV export, user management. Members: create/update/log, no deletes, no import, no user management. Enforced server-side on every route.
- **Lists:** exclude archived by default; `?includeArchived=true` works for Admin only.
- **DELETE → archive** on requisitions, people, candidates, tasks, touchpoints, companies, submissions (sets `archivedAt`, logs an event). Requisition archive does **not** delete touchpoints and does not unset links. Admin-only `POST .../restore` endpoints for each resource.
- **Requisitions:** POST resolves/creates the Company, sets `ownerId`/`collectedAt`, logs `requisition.created`, runs safe auto-attach (response includes `autoAttachedPersonId`, `autoAttachCandidates` when ambiguous, `companyCreated`, `companyWarnings`). PUT logs `requisition.stage_changed` with before/after on stage change (resets `stageUpdatedAt`), otherwise `record.updated`. Detail GET returns direct + company-matched people, touchpoints, candidates (archived excluded).
- **People:** POST resolves Company + safe auto-attach; PUT resolves a new company if the name changed and logs `person.updated` with changed fields; detail GET returns touchpoints + linked + company requisitions.
- **Touchpoints:** POST accepts requisitionId/personId/companyId (company-only notes now possible), sets `occurredAt`, updates the person's `lastContactedAt`/`nextFollowUpAt` best-effort, logs `touchpoint.created`. PUT logs `touchpoint.edited` with before/after (was silent before). `?due=true` still returns overdue-only; the dashboard label was corrected to "overdue".
- **Candidates + submissions:** `lib/submissions.ts` (`listSubmissions`, `createSubmission` with 404/409 handling, `updateSubmission` with status-change logging); routes `GET/POST /api/submissions`, `GET/PUT/DELETE /api/submissions/[id]`, `POST /api/submissions/[id]/restore`, `GET/POST /api/candidates/[id]/submissions`. The deprecated global `Candidate.status` is kept in sync from submission status (Shortlisted→Shortlisted, CV Sent→Sent as Referral, Hired→Placed, Rejected→Rejected). Model + API only — no Phase 2 submission workflow UI.
- **Tasks:** POST/PUT sync `done`/`status`/`completedAt` explicitly; PUT logs `task.completed` only on transition to Done.
- **Companies:** GET reads the Company collection (companyId-first, normalised-name fallback for unlinked records) and returns the old `CompanyDTO` shape plus `_id`, `name`, `normalizedName`, website, industry, location, source, `relationshipStatus`, `archivedAt`; POST (409 on normalised-name collision, near-duplicate warnings), PUT (rename is safe — links use companyId; collision → 409), DELETE archive (no cascade), restore.
- **Stats:** counts exclude archived; `followUpsDue` uses the unified definition. **Reports:** JSON for any signed-in user; `?format=csv` is Admin-only and logs `export.generated`; CSV values escaped. **Import:** Admin-only; rows validated with the create schemas; runs company resolution + safe auto-attach; logs `import.completed`; no duplicate detection yet (Phase 4 concern). **Activity:** GET with `?eventType=`, `?entityType=`, `?limit=` (default 100, max 200).
- `lib/types.ts` — new optional fields on all DTOs; `ActivityDTO` now has `eventType`/`actorId`/`actorName`/`occurredAt`/`before`/`after` (replaces old `actor` string); `CompanyDTO` extended; new `SubmissionDTO` and `SessionUserDTO`.

### Frontend (`components/Dashboard.tsx`, `components/RequisitionDetailView.tsx`, `app/globals.css`)
- `api()` helper redirects to `/login` on 401. `load()` fetches `/api/auth/me` (sets `me`) and, for Admins, `/api/auth/users`.
- `isAdmin` gating (client-side only; server enforces): Delete buttons hidden for Members; Import CSV button and Reports CSV download hidden for Members; detail-view delete callbacks only passed when Admin.
- Form saves wrapped in try/catch with a `formError` banner inside each form modal and the task form; `moveStage`/`sendReferral`/`toggleTask`/`runImport` errors go to the top-level error banner. `closeAllModals` clears `formError`.
- `moveStage` to "Closed" prompts for a close reason via `window.prompt` (aborts if empty), so "Move to next stage" keeps working at the last step.
- Sidebar shows "Signed in as {name} ({role}) · Sign out" (logout → `/api/auth/logout` → `/login`).
- **Users admin section** on the Dashboard view (Admin only): user list with last sign-in, "+ Add user" modal (name/email/password ≥ 8 chars/role), deactivate/reactivate toggle.
- `due` label corrected to "{n} overdue follow-up(s) — see the columns above." Activity feed shows `actorName` ("by …") when present.
- Stages list now includes "Placed"; `NEXT_STAGE_MEANING` updated; touchpoint type options extended (LinkedIn/Visit/Other).
- **No visual design change** — same dark theme, violet accent, same 7 views.

### Tooling, tests, docs
- `package.json` / `package-lock.json` — new deps: `bcryptjs`, `zod`, `mongodb-memory-server` (dev), `vitest` (dev), `@types/bcryptjs` (dev), `eslint` 8 + `eslint-config-next` 14 (dev, so `npm run lint` works non-interactively — the repo had no ESLint config at all). Scripts added: `test` (`vitest run`), `test:watch`.
- `.eslintrc.json` — `{ "extends": "next/core-web-vitals" }`.
- `vitest.config.ts` — alias `@` → repo root, node env, 120 s timeouts, sequential runs.
- `scripts/staging-db.mjs` — shared staging helper (`startMemoryMongo`, `stopMemoryMongo`, `seedBackup`, `expectedCounts`).
- `scripts/seed-staging.mjs` — one-shot restore test (seed backup into memory Mongo, verify counts).
- `scripts/migrate-phase1.mjs` — migration (see §2).
- `scripts/smoke-phase1.mjs` — end-to-end smoke test (see §4).
- `tests/` — 5 test files, 38 tests (see §3). `tests/helpers.ts` puts mongod data dirs under `~/workspace/.test-mongo/` (outside the repo) because `/tmp` here is a 512 MB tmpfs and stale 100–200 MB WiredTiger dirs from crashed runs once filled it and killed every later mongod at startup (fassert / exit 100); dirs are deleted on stop.
- `README.md` — rewritten: real 7-view app, auth setup + roles, data model, staging workflow, full project structure.
- This report (`PHASE1-REPORT.md`).

### Full file list (62 files vs base `352e9cd`)
```
.eslintrc.json, README.md, PHASE1-REPORT.md, vitest.config.ts
app/api/activity/route.ts
app/api/auth/login|logout|me|setup|users|users/[id]/route.ts (new)
app/api/candidates/[id]/restore/route.ts (new), [id]/route.ts, [id]/submissions/route.ts (new), route.ts
app/api/companies/[id]/restore/route.ts (new), [id]/route.ts (new), route.ts
app/api/import/route.ts
app/api/people/[id]/restore/route.ts (new), [id]/route.ts, route.ts
app/api/reports/route.ts
app/api/requisitions/[id]/restore/route.ts (new), [id]/route.ts, route.ts
app/api/stats/route.ts
app/api/submissions/[id]/restore/route.ts (new), [id]/route.ts (new), route.ts (new)
app/api/tasks/[id]/restore/route.ts (new), [id]/route.ts, route.ts
app/api/touchpoints/[id]/restore/route.ts (new), [id]/route.ts, route.ts
app/globals.css, app/login/page.tsx (new), app/setup/page.tsx (new)
components/Dashboard.tsx, components/RequisitionDetailView.tsx
lib/auth.ts (new), lib/autoAttach.ts, lib/company.ts (new), lib/constants.ts (new),
lib/http.ts (new), lib/models.ts, lib/submissions.ts (new), lib/types.ts, lib/validation.ts (new)
middleware.ts (new)
package.json, package-lock.json
scripts/migrate-phase1.mjs (new), scripts/seed-staging.mjs (new),
scripts/smoke-phase1.mjs (new), scripts/staging-db.mjs (new)
tests/auth.test.ts, tests/authGuard.test.ts, tests/autoAttach.test.ts,
tests/company.test.ts, tests/helpers.ts, tests/migration.test.ts (all new)
```

## 2. Migration (`scripts/migrate-phase1.mjs`)

- Standalone ESM (cannot import TS lib files; contains a copy of `normalizeCompanyName` — the test suite asserts it agrees with `lib/company.ts` on all 12 backup names). `--dry-run` is the default (no writes); `--apply` writes. Additive only, idempotent, fully logged.
- Steps: backfill Company records from distinct company strings; link Person/Requisition by `companyId`; backfill `stageUpdatedAt` (from `updatedAt`) and `collectedAt` (from `receivedDate`); set `Touchpoint.occurredAt` from `date` and `companyId` from the linked requisition/person; convert Candidate rows into CandidateSubmission records (status-mapped, `matchMethod: "migrated-from-candidate-status"`, `matchRationale` stating referral/hire dates are unknown — never invented); migrate Activity events (action strings mapped: "Moved to …" → `requisition.stage_changed`, "Logged … note" → `touchpoint.created`, "Created task" → `task.created`, etc.; `occurredAt` from `createdAt`; legacy `actor` → `actorName`; actorId stays null).

### Verified against the seeded staging DB (2026-12-08)
Dry-run reported:
```
companiesCreated: 12, requisitionsLinked: 12, peopleLinked: 3,
stageUpdatedAtBackfilled: 2, collectedAtBackfilled: 12,
touchpointsOccurredAtBackfilled: 1, touchpointsCompanyLinked: 1,
activityMigrated: 5, submissionsCreated: 0
```
Apply performed exactly those changes. A second apply reported **0 changes everywhere** (idempotent). Post-migration counts: companies 12, requisitions 12, people 3, touchpoints 1, candidates 0, candidatesubmissions 0, activities 5. The migration test (`tests/migration.test.ts`) re-verifies this on every run, including with 2 seeded test candidates (both converted to submissions with the correct mapped statuses).

## 3. Tests (`npm test` — vitest)

**38 tests, 5 files, 0 failures, ~28 s** (run by the implementation coordinator on the final code; the suite was written and green-lit by a delegated test author).

| File | Tests | Covers |
|---|---|---|
| `tests/auth.test.ts` | 9 | bcrypt hash/verify, salt, session create/verify/expiry, unknown token, deactivated user, session delete |
| `tests/company.test.ts` | 9 | normalization, case-insensitive dedupe, near-duplicate warnings, all 12 backup names |
| `tests/autoAttach.test.ts` | 6 | exactly-one attach, several → ambiguous/no attach, none, Dormant never attached, open-requisition linking |
| `tests/authGuard.test.ts` | 11 | unauthenticated GET → 401 on 9 routes, unauthenticated POST → 401, authenticated GET → 200 |
| `tests/migration.test.ts` | 3 | dry-run writes nothing, apply links/creates/migrates correctly, second apply changes nothing |

Two harness failures were found and fixed in test code only (no app-source bug): (1) static import of `@/lib/auth` pinned `MONGODB_URI` before the test DB started → dynamic imports in `beforeAll`; (2) `/tmp` tmpfs exhaustion from stale mongod data dirs → data dirs moved to `~/workspace/.test-mongo/` with cleanup on stop/failure.

One deliberate test deviation: "ZeroSoft" vs "Zero Soft 26" does **not** trigger a near-duplicate warning — Levenshtein("zerosoft", "zero soft 26") = 4, above the ≤ 3 threshold in `lib/company.ts`. The test documents this explicitly and uses pairs that genuinely trigger the warning ("ZeroSoft" → "Zero Soft", distance 1).

## 4. Smoke test (`node scripts/smoke-phase1.mjs`)

Boots a staging stack (in-memory Mongo seeded from the Phase 0 backup + migration applied + `next dev`) and exercises the app over real HTTP. **37/37 checks passed:**

- Restore: seeded counts match the backup exactly (12 / 3 / 1 / 0 / 0 / 5)
- Migration: dry-run plans 12 companies; apply succeeds; second apply changes nothing
- Dev server responds on the staging DB
- Setup: first Admin created (201); second setup rejected (409)
- Login: wrong password → 401; correct password → 200 + `pr_session` cookie
- Guards: unauthenticated GET `/api/requisitions`, `/api/activity`, CSV export → 401
- CRUD: create person (company auto-created), requisition (companyId linked), touchpoint, task; stage move to Contacting; close without reason → 400; close with reason → 200
- Archive-not-delete: DELETE archives (200, `archived: true`); hidden from lists; still fetchable by id with `archivedAt`; touchpoints survive; Admin restore works
- Member role: can read; DELETE → 403; import → 403; CSV export → 403; user list → 403
- Rate limit: 6th rapid failed login → 429
- Records intact: all 12 backup requisition ids still exist; companies 13 (12 + 1 smoke company); people 4 (3 + 1); touchpoints 2 (1 + 1); activity events 19 (5 backup + 14 new)

Staging-only smoke credentials: `admin@staging.local` / `StagingPass123!`, `member@staging.local` / `MemberPass123!` — **never production credentials**.

## 5. Build & lint

- `npm run build` — **passes** (production build, all 38 routes listed, middleware 26.6 kB). Two type errors were found and fixed during the phase: a `_req`/`req` mismatch in `app/api/auth/users/[id]/route.ts`, and a `lean()` → `IActivity` cast in `lib/models.ts`. One build failure was fixed by splitting `lib/constants.ts` out of `lib/auth.ts` (Edge runtime cannot import Mongoose). A duplicate `expiresAt` index warning was fixed by removing `index: true` from the Session field (the TTL index call stays).
- `npm run lint` — **passes** with 1 pre-existing warning: `components/RequisitionDetailView.tsx:108` (`allCandidates` useMemo dependency, pre-existing, out of scope for Phase 1). One pre-existing `openDetail` useCallback warning in `Dashboard.tsx` was fixed along the way.

## 6. What remains incomplete / deferred

- **Restore is API-only.** Archived records can be restored via `POST .../restore` (Admin), but there is no restore button in the dashboard UI. (Phase 2 UI.)
- **No Phase 2 submission workflow UI.** CandidateSubmission model + migration + API exist; the dashboard still uses the deprecated global `Candidate.status` for display.
- **No duplicate detection in import.** Re-importing the same CSV can still create duplicates; the import summary says so. (Phase 4 import preview.)
- **Login rate limit is per server instance.** Acceptable for a 2-person tool; a shared store (e.g. Redis) would be needed for multi-instance deployments.
- **Follow-up "due" window uses server local time** for the start-of-today boundary; full Asia/Dhaka boundary reporting is a Phase 3 concern.
- **Narrow-viewport visual check was not possible in this environment.** The frontend changes are small (banners, one Users section, sidebar line) and reuse existing styles, but a real browser check at 390 px has not been done.
- **Touchpoint `direction` (Outbound/Inbound) and the `outcome` enum** are Phase 2 items; `outcome` stays free text at the DB level. `TOUCHPOINT_OUTCOMES` exists as a suggestion for Phase 2.
- **Atlas-native backup status is unverified.** The Phase 0 backup is an API export (`~/workspace/backups/2026-12-08-phase0/*.json`), not an Atlas snapshot. Verify Atlas backup / a staging cluster before any production migration run.
- **The pending compact-rows fix (`352e9cd`) is still unapproved and not live.** It is the base of this branch and nothing more; do not push it as part of Phase 1.

## 7. Known limitations

- bcryptjs (not Argon2id) for password hashing — acceptable per the blueprint, avoids native-build risk.
- `Candidate.status` is a deprecated display field, synced from submissions, until the Phase 2 submission UI lands.
- `GET /api/reports` JSON is available to Members; only CSV export is Admin-only.
- Login rate limiting is in-memory per instance (see §6).
- The migration script duplicates `normalizeCompanyName` in plain JS (it cannot import TS lib files); the test suite guards agreement on all 12 backup names.
- `middleware.ts` cannot check session validity against the DB (Edge runtime); each API route re-validates the session in its handler, so a revoked/expired token is still rejected by the API even if the middleware lets the page shell through.

## 8. Production rollout steps (exact)

**Do not run these until the user approves this report and the branch is merged to `main`.**

1. Merge `phase1-auth-foundation` into `main` and push. Vercel redeploys automatically (project `pr-management`, https://pr-management-tawny.vercel.app/).
2. **Before the migration, take a fresh backup of the live Atlas database** (export via the API, as in Phase 0, or an Atlas snapshot — verify it is restorable).
3. Run the migration against the live database from a machine with Atlas access:
   ```bash
   MONGODB_URI="mongodb+srv://<user>:<password>@<cluster>.mongodb.net/pr-partner?retryWrites=true&w=majority" \
     node scripts/migrate-phase1.mjs --dry-run
   # Check the dry-run output (expect: companiesCreated 12, requisitionsLinked 12,
   # peopleLinked 3, activityMigrated 5, submissionsCreated 0 — numbers will differ
   # if live data changed since 2026-12-08; confirm they look right first)
   MONGODB_URI="mongodb+srv://<user>:<password>@<cluster>.mongodb.net/pr-partner?retryWrites=true&w=majority" \
     node scripts/migrate-phase1.mjs --apply
   # Re-run --apply once more; it must report 0 changes everywhere.
   ```
   The migration is additive and idempotent; it does not delete or overwrite any existing record.
4. **No new environment variables are needed.** `MONGODB_URI` (already set in Vercel) is the only one. Session cookies need no extra secret.
5. **Create the first Admin:** open `https://pr-management-tawny.vercel.app/setup`, fill in name / email / password, submit. The setup page refuses (409) once any user exists, so do this promptly and keep the credentials safe — it is the only way in until a second Admin is created from the Users section.
6. Sign in at `/login` and verify: the 12 requisitions, 3 people, 1 touchpoint and activity history are all present; the Companies view lists 12 companies; the Users section shows the Admin.
7. Create the second user (Member) from the Dashboard → Users section.
8. Tell the team: old bookmarked URLs now redirect to `/login` until signed in; Members cannot delete/archive, import, or export CSV — ask an Admin for those.

## 9. Preconditions (from the authorization)

- **Source backup:** repo at `352e9cd`, clean working tree; `repo-backup.bundle` in the backup directory (verified with `git bundle verify` by the parent agent). Branch `phase1-auth-foundation` created from it.
- **Database backup:** `~/workspace/backups/2026-12-08-phase0/*.json` — requisitions 12, people 3, touchpoints 1, candidates 0, tasks 0, activity 5; stats/reports aggregates matched live at capture time.
- **Restore test — PASSED:** `node scripts/seed-staging.mjs` restores all 6 collections with exact counts into in-memory Mongo (exit 0). Re-verified inside the smoke test on every run.
- **Separate staging environment:** all development/testing against `mongodb-memory-server` only. The live Atlas database was never touched from this machine (direct Atlas access is blocked by the egress proxy anyway).
