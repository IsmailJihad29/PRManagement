// Auth on/off switch — the single source of truth for whether
// authentication is enforced.
//
// PAUSED per user request (2026-12-08): authentication is OFF unless
// `AUTH_ENABLED` is set to exactly `"true"`. The default (unset, "false",
// anything else) is PAUSED — deliberately, because no Admin account
// exists yet: an unset env var must never produce a login wall nobody
// can get past. All auth code is kept intact; this only gates it.
//
// To RE-ENABLE auth: set `AUTH_ENABLED=true` in the environment (e.g.
// Vercel project settings) — no code change needed. NOTE: middleware
// reads the env at build time, so changing it in Vercel requires a
// redeploy before it takes effect on page routing; API routes read it
// at call time, so they pick it up on the next request after deploy.
//
// Edge-safe: plain process.env read only — no Node APIs, no DB imports.
// middleware.ts imports this directly (it cannot import lib/auth.ts,
// which pulls in Mongoose).
export function isAuthEnabled(): boolean {
  return process.env.AUTH_ENABLED === "true";
}

/**
 * Id of the synthetic paused user returned by getAuth() while auth is
 * paused. It MUST be a valid 24-char hex ObjectId: the id flows into
 * ObjectId-typed fields all over the app (ownerId on every create,
 * actorId in logActivity, Company.ownerId via new ObjectId(...)), and
 * a non-hex id like "auth-paused" throws BSONError / CastError on the
 * first write. The all-zero id can never collide with a real user —
 * MongoDB assigns random ObjectIds — and it matches no User document,
 * so nothing ever resolves it to a real account.
 */
export const PAUSED_USER_ID = "000000000000000000000000";
