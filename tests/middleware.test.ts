import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { middleware } from "@/middleware";

// Middleware tests — no database involved. middleware.ts only imports
// @/lib/constants and @/lib/auth/config (plain env read, no Mongoose),
// so a static import is safe here (unlike the API route tests, where
// MONGODB_URI must be set before the dynamic import).
//
// AUTH PAUSE (2026-12-08): isAuthEnabled() reads process.env at CALL
// time, so each test toggles AUTH_ENABLED and restores it afterwards.

function req(url: string, cookie?: string): NextRequest {
  return new NextRequest(url, cookie ? { headers: { cookie } } : undefined);
}

describe("middleware — auth pause switch", () => {
  let savedAuthEnabled: string | undefined;

  beforeEach(() => {
    savedAuthEnabled = process.env.AUTH_ENABLED;
  });

  afterEach(() => {
    if (savedAuthEnabled === undefined) delete process.env.AUTH_ENABLED;
    else process.env.AUTH_ENABLED = savedAuthEnabled;
  });

  describe("paused (AUTH_ENABLED unset — the default)", () => {
    beforeEach(() => {
      delete process.env.AUTH_ENABLED;
    });

    it("GET / passes through without a cookie (no redirect to /login)", () => {
      const res = middleware(req("http://localhost/"));
      expect(res.status).toBe(200);
      expect(res.headers.get("location")).toBeNull();
    });

    it("GET /login redirects to /", () => {
      const res = middleware(req("http://localhost/login"));
      expect([307, 308]).toContain(res.status);
      expect(res.headers.get("location")).toBe("http://localhost/");
    });

    it("GET /setup redirects to /", () => {
      const res = middleware(req("http://localhost/setup"));
      expect([307, 308]).toContain(res.status);
      expect(res.headers.get("location")).toBe("http://localhost/");
    });

    it("GET /api/stats passes through without a cookie (no 401)", () => {
      const res = middleware(req("http://localhost/api/stats"));
      expect(res.status).toBe(200);
      expect(res.headers.get("location")).toBeNull();
    });
  });

  describe("enabled (AUTH_ENABLED=true)", () => {
    beforeEach(() => {
      process.env.AUTH_ENABLED = "true";
    });

    it("GET / without a cookie redirects to /login", () => {
      const res = middleware(req("http://localhost/"));
      expect([307, 308]).toContain(res.status);
      expect(res.headers.get("location")).toBe("http://localhost/login");
    });

    it("GET /api/stats without a cookie returns 401", async () => {
      const res = middleware(req("http://localhost/api/stats"));
      expect(res.status).toBe(401);
      const body = await res.json();
      expect(body.error).toBe("Please sign in to continue.");
    });

    it("GET / with a session cookie passes through", () => {
      const res = middleware(req("http://localhost/", "pr_session=some-token"));
      expect(res.status).toBe(200);
      expect(res.headers.get("location")).toBeNull();
    });

    it("GET /login stays public", () => {
      const res = middleware(req("http://localhost/login"));
      expect(res.status).toBe(200);
    });
  });
});
