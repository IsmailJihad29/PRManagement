import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { SESSION_COOKIE } from "@/lib/constants";
import { isAuthEnabled } from "@/lib/auth/config";

/**
 * Page protection (defence in depth — every API route ALSO validates the
 * session server-side in its handler; middleware cannot do that because
 * it runs on the Edge runtime without database access).
 *
 * ENABLED (AUTH_ENABLED === "true"):
 * - No session cookie + page route → redirect to /login.
 * - No session cookie + /api/* route → 401 JSON (never an HTML redirect).
 * - /login, /setup and /api/auth/* are public.
 * - /api/admin/migrate is public to middleware (its own header key
 *   protects it) — see the pass-through below.
 *
 * PAUSED (default, per user request 2026-12-08): every request passes
 * through with NO cookie check and NO redirect — except /login and
 * /setup, which redirect to "/" (they must not be usable while paused).
 * /api/auth/* is also let through here, but the auth routes themselves
 * answer 403 while paused (except /api/auth/me, which returns the
 * synthetic paused user, and /api/auth/logout, which is a no-op ok).
 */
const PUBLIC_PAGES = ["/login", "/setup"];

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  if (!isAuthEnabled()) {
    // Auth paused: /login and /setup must not be usable — send them home.
    if (PUBLIC_PAGES.some((p) => pathname === p || pathname.startsWith(`${p}/`))) {
      const url = req.nextUrl.clone();
      url.pathname = "/";
      return NextResponse.redirect(url);
    }
    return NextResponse.next();
  }

  // One-time migration route: protected by its own header key, not by a
  // session — it must stay reachable even after auth is re-enabled, until
  // the route is removed.
  if (pathname.startsWith("/api/auth") || pathname === "/api/admin/migrate") return NextResponse.next();

  const hasCookie = req.cookies.has(SESSION_COOKIE);

  if (pathname.startsWith("/api/")) {
    if (!hasCookie) {
      return NextResponse.json({ error: "Please sign in to continue." }, { status: 401 });
    }
    return NextResponse.next();
  }

  if (PUBLIC_PAGES.some((p) => pathname === p || pathname.startsWith(`${p}/`))) {
    return NextResponse.next();
  }

  if (!hasCookie) {
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    return NextResponse.redirect(url);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
