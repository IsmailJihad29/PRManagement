// Edge-safe constants (no imports). middleware.ts runs on the Edge
// runtime, so it cannot import anything that pulls in Mongoose — it
// imports the session cookie name from here, not from lib/auth.ts.
export const SESSION_COOKIE = "pr_session";
// 7 days, in seconds (cookie maxAge) and milliseconds (DB expiry).
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
