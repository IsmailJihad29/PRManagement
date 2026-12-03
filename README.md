# PR Partner Relation Management — Dashboard

Dashboard-only web app for a recruitment / candidate referral business.
Collect requisitions from Facebook, WhatsApp, Instagram, LinkedIn and other
sources → find who to contact at each company → establish the connection →
follow up by email / WhatsApp / phone call → book the requisition → shortlist
candidates → send them as referrals to (mostly tech) companies.

**This is not a landing page.** Opening the app goes straight to the dashboard.

## What it includes

- **Dashboard:** one page, in this order — the 5-step flow (collect requisition → find who to contact → establish connection → follow up & book → shortlist & refer), stats, follow-ups-due strip, **People & Connections first**, then the Pipeline, then Candidates. This matches the PR Partner tracker v3 look.
- **Step-by-step flow for every requisition:** each requisition shows a 6-step progress stepper (1 Collect → 2 Find who to contact → 3 Establish connection → 4 Follow up & book → 5 Shortlist candidates → 6 Send referral / Placed). Completed steps are checked, the current step is highlighted, and a "Next:" box says in plain words what to do next, with one button that does it (add the contact person, log a follow-up, shortlist a candidate, or send the referral). Pipeline cards show "Step X of 6", days in the current stage, and a "Move to next stage" button that says what the next stage means.
- **Today — what to do:** a section at the top with overdue follow-ups, due today, waiting for a reply, and new requisitions, plus a to-do list with priority (High / Medium / Low), due date and assignee (e.g. office manager). Check a task off when it is done.
- **Communication notes (timeline):** every call, WhatsApp, email or meeting is a note with date, who you spoke to, a summary, what they said / promised, the next step, reply status (Waiting for reply / Replied / No reply yet) and next follow-up date. The full conversation history shows in chronological order on the requisition and on the person. Notes can be added, edited and deleted, and a note can belong to a person even before there is a requisition.
- **Reports:** weekly / monthly summary, requisitions by source and by stage, conversion funnel (New → Booked → Referred → Placed), placements by company, last-6-months bars, and a recent-activity log. Export as CSV (Download CSV button, or `/api/reports?format=csv`) and print from the browser.
- **Candidate matching:** when you open a requisition, matching candidates (skills overlap, with a % match) are listed, with one click to shortlist them for that role.
- **Company / Partner profiles:** one card per company with all its requisitions, contacts, placements and Active Partner vs Dormant status. Click to open the full profile.
- **Team / professional polish:** assign a requisition to a team member, set a deadline and tags, search covers skills and tags, and import requisitions or people from a CSV file (Import CSV button, max 200 rows, only known columns are accepted). An activity log records stage moves, new notes, tasks and imports.
- **Pipeline:** New → Contacting → Booked → Shortlisting → Referred → Closed,
  with source filter (Facebook / WhatsApp / Instagram / LinkedIn / Other)
  and search.
- **Requisitions:** create / edit / delete. Fields: company, role/title,
  source, source link, headcount, skills, budget/salary, location, priority,
  received date, status, notes.
- **People & Connections directory:** all contact people across companies.
  Fields: name, role, company, email, phone, WhatsApp, LinkedIn, connection
  status (To Find / To Contact / Connecting / Connected / Active Partner /
  Dormant), notes, linked requisition. Search / filter by status and company,
  one-tap mailto / tel / WhatsApp / LinkedIn links, “still to establish” view.
- **Requisition detail:** contacts, follow-up timeline, add a touchpoint
  (Email / WhatsApp / Phone Call, date, notes, next follow-up date), and the
  candidate shortlist.
- **Candidates:** name, role/skills, experience, phone, email, LinkedIn /
  resume link, status (Shortlisted → Sent as Referral → Placed / Rejected),
  linked requisition.

## Stack

Next.js 14 App Router (TypeScript) + Mongoose + MongoDB. API routes under
`app/api/` (`/api/requisitions`, `/api/people`, `/api/touchpoints`,
`/api/candidates`, `/api/stats`, `/api/reports`, `/api/tasks`,
`/api/activity`, `/api/companies`, `/api/import`). No real connection string is in the code —
the app reads `MONGODB_URI` from the environment only.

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

## 3) Deploy to Netlify (alternative)

1. Push this folder to GitHub.
2. Go to https://app.netlify.com → **Add new site → Import an existing project**.
3. Pick the repository. Netlify uses `netlify.toml` in this project
   (`npm run build`, Next.js Runtime plugin).
4. Before deploying, add the environment variable:
   **Site settings → Environment variables → `MONGODB_URI`** = your Atlas string.
5. Click **Deploy**. Your app is live at the `*.netlify.app` URL Netlify shows.

## 4) Run locally

```bash
npm install
cp .env.example .env.local
# Edit .env.local and paste your real MONGODB_URI
npm run dev
# Open http://localhost:3000
```

Other commands: `npm run build` (production build), `npm start` (serve it).

## If the database is not connected

The app does **not** crash silently. The dashboard shows a yellow
“Database not connected yet” box explaining that `MONGODB_URI` must be set,
and the API routes return HTTP 503 with the same message. Set the variable
and restart / redeploy.

## Project structure

```
app/
  layout.tsx            Root layout (no landing page — straight to dashboard)
  page.tsx              Dashboard home page
  globals.css           Dashboard styling (sidebar + cards + pipeline)
  requisitions/[id]/page.tsx   Requisition detail page
  api/
    requisitions/route.ts  +  [id]/route.ts
    people/route.ts         +  [id]/route.ts
    candidates/route.ts     +  [id]/route.ts
    touchpoints/route.ts
    stats/route.ts
components/Dashboard.tsx    All dashboard views, forms and detail drawer
lib/
  mongodb.ts            Mongoose connection (cached, env-only)
  models.ts             Requisition / Person / Touchpoint / Candidate schemas
  types.ts              API response shapes
vercel.json             Vercel build settings
netlify.toml            Netlify build settings + Next.js Runtime
.env.example            Placeholder for MONGODB_URI — copy to .env.local
```
