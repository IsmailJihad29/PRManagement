# PR Partner Relation Management — Dashboard

Dashboard-only web app for a recruitment / candidate referral business.
Collect requisitions from Facebook, WhatsApp, Instagram, LinkedIn and other
sources → find who to contact at each company → establish the connection →
follow up by email / WhatsApp / phone call → book the requisition → shortlist
candidates → send them as referrals to (mostly tech) companies.

**This is not a landing page.** Opening the app goes straight to the dashboard.

## Views (7)

- **Dashboard:** the 5-step flow (collect requisition → find who to contact → establish connection → follow up & book → shortlist & refer), stats, follow-ups-due strip, **People & Connections first**, then the Pipeline, then Candidates. Each requisition shows a 6-step progress stepper (1 Collect → 2 Find who to contact → 3 Establish connection → 4 Follow up & book → 5 Shortlist candidates → 6 Send referral / Placed) with days in the current stage and a "Move to next stage" button that says what the next stage means. Stages: New → Contacting → Booked → Shortlisting → Referred → Placed → Closed.
- **People:** contact directory — name, role, company, email, phone, WhatsApp, LinkedIn, connection status (To Find / To Contact / Connecting / Connected / Active Partner / Dormant), notes, linked requisition. Search / filter by status and company, one-tap mailto / tel / WhatsApp / LinkedIn links, "still to establish" view.
- **Companies:** one card per company with all its requisitions, contacts, placements and Active Partner vs Dormant status. Click to open the full profile.
- **Pipeline:** stage board with source filter (Facebook / WhatsApp / Instagram / LinkedIn / Other) and search.
- **Requisitions:** create / edit / archive. Fields: company, role/title, source, source link, headcount, skills, budget/salary, location, priority, received date, status, notes. Closing a requisition requires a close reason. "Deleted" records are archived, not hard-deleted — an Admin can restore them.
- **Candidates:** name, role/skills, experience, phone, email, LinkedIn / resume link, linked requisition. Status is a per-requisition submission status (Matched → Shortlisted → CV Sent → Interview → Offer → Hired / Rejected / Withdrawn / On Hold); the global `Candidate.status` is a deprecated display field kept in sync from submissions.
- **Reports:** weekly / monthly summary, requisitions by source and by stage, conversion funnel (New → Booked → Referred → Placed), placements by company, last-6-months bars, recent-activity log. CSV export (Admin only) at `/api/reports?format=csv`, with values escaped against spreadsheet formula injection.
- **Tasks / Today:** to-do list with priority (High / Medium / Low), due date and assignee, plus overdue follow-ups and due-today items. A follow-up counts as "due" when its next-follow-up date falls in [start of today, now + 24h); anything earlier is "overdue".

Every requisition has a **detail view** with its contacts, a follow-up timeline
(communication notes: call, WhatsApp, email, meeting, LinkedIn, visit, other —
with date, who you spoke to, a summary, what they said / promised, the next
step, reply status and next follow-up date), and the candidate shortlist.
Notes can be added, edited and archived, and a note can belong to a person or
a company even before there is a requisition.

**Candidate matching:** when you open a requisition, matching candidates
(skills overlap, with a % match) are listed, with one click to shortlist them
for that role.

**Import:** Admins can import requisitions or people from a CSV file (Import
CSV button, max 200 rows, only known columns are accepted). Import resolves
companies and runs the same safe auto-attach as the forms.

## Authentication & roles (Phase 1)

The app is **sign-in only**. There is **no default password** and no
hardcoded credential anywhere.

- **First run:** open `/setup` and create the first Admin account. The setup
  page only works while zero users exist; after that it refuses with 409.
- **Sign in** at `/login`. Sessions last 7 days and are stored as a
  SHA-256-hashed random token in MongoDB, in an HttpOnly, SameSite=Lax
  cookie (Secure in production).
- **Roles:**
  - **Admin** — everything: user management, archive / restore, import,
    CSV export.
  - **Member** — create / update / log notes and tasks; **no** archive or
    delete, **no** import, **no** CSV export, **no** user management.
  Roles are enforced on the server in every API route; the dashboard also
  hides the buttons a Member cannot use.
- **Users admin:** on the Dashboard view, Admins see a Users section to add
  users (name, email, password ≥ 8 characters, role) and deactivate /
  reactivate them. Deactivating a user ends their sessions immediately. An
  Admin cannot change or deactivate their own account.
- **Login rate limit:** 5 failed logins per IP in 15 minutes, then HTTP 429.
  The limit is per server instance (documented in the code); fine for a
  2-person tool, not for a public service.
- Unauthenticated API calls return **401 JSON**, never data.

## Data model (Phase 1)

- **Company** — the single source of truth for a company. `normalizedName`
  (lowercase, trimmed, punctuation collapsed) is unique. Forms still accept a
  company name string; the server resolves or creates the Company and warns
  on near-duplicates (same first word + Levenshtein ≤ 3) but never silently
  merges. The old free-text `company` string is kept on requisitions/people
  during the transition, deprecated as a key.
- **CandidateSubmission** — one row per (candidate, requisition) pair
  (compound unique index), with matchScore, matchRationale, matchMethod,
  status, referredAt, interview events, offer/hire dates and a result reason.
- **Activity** — a structured event log (`eventType`, `entityType`,
  `entityId`, `relatedIds`, `actorId`/`actorName`, `occurredAt`,
  before/after snapshots, `requestId` for idempotency). Every create,
  update, archive, stage change, touchpoint edit, referral, import and
  export is logged. The human-readable `action` summary is kept for the
  dashboard feed.
- **Soft delete** — Requisition, Person, Candidate, Touchpoint, Task,
  Company and CandidateSubmission all have `archivedAt`. Lists exclude
  archived records by default; Admins can pass `?includeArchived=true`.
  Archiving a requisition never deletes its touchpoints.
- **Safe auto-attach** — when a requisition is created, exactly one eligible
  contact for that company is attached automatically. If several exist, none
  is attached (the response lists the candidates so the UI can ask). Dormant
  contacts are never attached automatically.
- **Validation** — all POST/PUT bodies are validated with zod (max lengths,
  email format, enum checks, salaryMin ≤ salaryMax, headcount ≥ 1). PUT
  bodies cannot overwrite `createdAt`, `stageUpdatedAt`, `actorId`,
  `archivedAt`, `passwordHash` or `role`. Errors are generic 500s to the
  client with details only in the server log; form failures show an error
  banner inside the modal.

## Stack

Next.js 14 App Router (TypeScript) + Mongoose + MongoDB. API routes under
`app/api/` (`/api/requisitions`, `/api/people`, `/api/touchpoints`,
`/api/candidates`, `/api/submissions`, `/api/companies`, `/api/stats`,
`/api/reports`, `/api/tasks`, `/api/activity`, `/api/import`,
`/api/auth/*`). No real connection string is in the code — the app reads
`MONGODB_URI` from the environment only. Indexes follow the Phase 0 audit
(§C7); see `PHASE1-REPORT.md` for the full change list.

## What I need from you (before you deploy)

Only one thing — your **MongoDB Atlas connection string**. Everything else
is already in this project.

1. A free MongoDB Atlas account + a free (M0) cluster.
2. In Atlas: Database Access → create a database user (username + password).
3. In Atlas: Network Access → add your IP, or `0.0.0.0/0` to allow access
   from anywhere (simplest for Vercel / Netlify).
4. In Atlas: Databases → Connect → Drivers → copy the connection string.
   It looks like:
   `mongodb+srv://<username>:<password>@<cluster>.mongodb.net/pr-partner?retryWrites=true&w=majority`
5. Replace `<username>`, `<password>` and `<cluster>` with your real values.
   Keep this string private — never commit it, never paste it into a public
   page. It goes only in `.env.local` (locally) or in the Vercel / Netlify
   environment-variable settings (when deployed).

Nothing else is needed: no API keys, no other accounts, no domain (Vercel /
Netlify give you a free `*.vercel.app` / `*.netlify.app` address).

## 1) Create the MongoDB Atlas database

1. Go to https://cloud.mongodb.com and create a free account.
2. Create a project, then **Build a Database** → choose the free **M0** tier.
3. Create a database user (Database Access) and allow network access
   (Network Access → `0.0.0.0/0`).
4. Copy the connection string as described above. The database name in the
   string is `pr-partner` — the app creates the collections on first use.

## 2) Deploy to Vercel (preferred)

1. Push this folder to GitHub (or GitLab / Bitbucket).
2. Go to https://vercel.com → **Add New → Project** → import the repository.
3. Vercel auto-detects Next.js — leave the build settings as they are
   (`vercel.json` already sets them).
4. Before deploying, add the environment variable:
   **Settings → Environment Variables → `MONGODB_URI`** = your Atlas string.
5. Click **Deploy**. Your app is live at the `*.vercel.app` URL Vercel shows.
6. Any later `git push` redeploys automatically.

**After the first deploy, create the first Admin:** open
`https://<your-app>/setup`, fill in name / email / password, and sign in at
`/login`. There is no default password. Keep that Admin email/password
safe — it is the only way in until a second Admin is created.

## 3) Deploy to Netlify (alternative)

1. Push this folder to GitHub.
2. Go to https://app.netlify.com → **Add new site → Import an existing project**.
3. Pick the repository. Netlify uses `netlify.toml` in this project
   (`npm run build`, Next.js Runtime plugin).
4. Before deploying, add the environment variable:
   **Site settings → Environment variables → `MONGODB_URI`** = your Atlas string.
5. Click **Deploy**. Your app is live at the `*.netlify.app` URL Vercel shows.
6. After the first deploy, create the first Admin at `/setup` (see above).

## 4) Run locally

```bash
npm install
cp .env.example .env.local
# Edit .env.local and paste your real MONGODB_URI
npm run dev
# Open http://localhost:3000
```

Other commands: `npm run build` (production build), `npm start` (serve it),
`npm run lint` (ESLint), `npm test` (vitest unit + migration tests),
`node scripts/smoke-phase1.mjs` (end-to-end smoke against a staging DB).

## Staging workflow (development, never production data)

All development and testing runs against a **local in-memory MongoDB**
(`mongodb-memory-server`), seeded from the verified Phase 0 backup. The
live Atlas database is never touched from this machine.

```bash
# 1. Restore the backup into a staging DB and verify counts
node scripts/seed-staging.mjs

# 2. Dry-run the Phase 1 migration, then apply it
MONGODB_URI=<staging-uri> node scripts/migrate-phase1.mjs --dry-run
MONGODB_URI=<staging-uri> node scripts/migrate-phase1.mjs --apply

# 3. Run the app against the staging DB
MONGODB_URI=<staging-uri> npm run dev

# 4. Full smoke test (does 1–3 itself, then exercises auth/CRUD/archive/roles)
node scripts/smoke-phase1.mjs
```

`scripts/staging-db.mjs` holds the shared staging helpers
(`startMemoryMongo`, `seedBackup`, `expectedCounts`).
Staging test credentials live only in local `.env.local` (gitignored) and
are never production credentials.

## If the database is not connected

The app does **not** crash silently. The dashboard shows a yellow
"Database not connected yet" box explaining that `MONGODB_URI` must be set,
and the API routes return HTTP 503 with the same message. Set the variable
and restart / redeploy.

## Project structure

```
app/
  layout.tsx            Root layout (no landing page — straight to dashboard)
  page.tsx              Dashboard home page
  globals.css           Dashboard styling (sidebar + cards + pipeline)
  login/page.tsx        Sign-in page
  setup/page.tsx        One-time first-Admin setup page
  requisitions/[id]/page.tsx   Requisition detail page
  api/
    requisitions/route.ts  +  [id]/route.ts  +  [id]/restore/route.ts
    people/route.ts         +  [id]/route.ts  +  [id]/restore/route.ts
    candidates/route.ts     +  [id]/route.ts  +  [id]/submissions/route.ts
    submissions/route.ts    +  [id]/route.ts  +  [id]/restore/route.ts
    companies/route.ts      +  [id]/route.ts  +  [id]/restore/route.ts
    touchpoints/route.ts    +  [id]/route.ts  +  [id]/restore/route.ts
    tasks/route.ts          +  [id]/route.ts  +  [id]/restore/route.ts
    stats/route.ts
    reports/route.ts
    activity/route.ts
    import/route.ts
    auth/login/route.ts  auth/logout/route.ts  auth/me/route.ts
    auth/setup/route.ts  auth/users/route.ts  auth/users/[id]/route.ts
middleware.ts           Edge middleware: session-cookie check for pages + API
components/Dashboard.tsx    All dashboard views, forms and detail drawer
components/RequisitionDetailView.tsx
lib/
  mongodb.ts            Mongoose connection (cached, env-only)
  models.ts             User / Session / Company / CandidateSubmission /
                        Activity / Requisition / Person / Touchpoint /
                        Candidate / Task schemas + logActivity
  auth.ts               Password hashing, sessions, getAuth, rate limiting
  constants.ts          Edge-safe session constants (cookie name, TTL)
  company.ts            normalizeCompanyName, findOrCreateCompany,
                        near-duplicate warnings
  autoAttach.ts         Safe auto-attach (exactly-one rule, never Dormant)
  validation.ts         Zod schemas + protected-field stripping
  http.ts               Error mapping, CSV escaping, follow-up due window
  submissions.ts        Submission list/create/update helpers
  types.ts              API response shapes
scripts/
  staging-db.mjs        In-memory staging DB + backup seed (shared helper)
  seed-staging.mjs      One-shot restore test
  migrate-phase1.mjs    Phase 1 migration (--dry-run default, --apply writes)
  smoke-phase1.mjs      End-to-end smoke test (staging DB + dev server)
tests/                  Vitest unit + migration tests
PHASE1-REPORT.md        Phase 1 completion report
vercel.json             Vercel build settings
netlify.toml            Netlify build settings + Next.js Runtime
.env.example            Placeholder for MONGODB_URI — copy to .env.local
```
