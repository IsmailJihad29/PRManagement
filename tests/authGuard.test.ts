import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { NextRequest } from "next/server";
import { startTestDb, stopTestDb } from "./helpers";

// lib/mongodb.ts reads process.env.MONGODB_URI at import time, and
// lib/auth.ts imports lib/mongodb — so NOTHING under @/lib may be
// statically imported here. The route modules AND the auth helpers are
// imported dynamically, after startTestDb() has set the env var.
// (A static `import { getAuth } from "@/lib/auth"` at the top silently
// pins MONGODB_URI to undefined and every route answers 503.)

// lib/mongodb.ts reads process.env.MONGODB_URI at import time, so the
// route modules MUST be imported dynamically, after startTestDb() has
// set the env var — never as static imports at the top of this file.
//
// AUTH PAUSE (2026-12-08): isAuthEnabled() reads process.env at CALL
// time, so the two describes below toggle AUTH_ENABLED per describe
// and the same imported route modules change behaviour accordingly.
// Paused is the default (env unset); enabled sets AUTH_ENABLED="true"
// and restores/deletes it afterwards so no state leaks between files.
type RouteModule = { GET?: (req: NextRequest) => Promise<Response>; POST?: (req: NextRequest) => Promise<Response> };

const GET_ROUTES: { path: string; url: string }[] = [
  { path: "@/app/api/requisitions/route", url: "http://localhost/api/requisitions" },
  { path: "@/app/api/people/route", url: "http://localhost/api/people" },
  { path: "@/app/api/stats/route", url: "http://localhost/api/stats" },
  { path: "@/app/api/activity/route", url: "http://localhost/api/activity" },
  { path: "@/app/api/companies/route", url: "http://localhost/api/companies" },
  { path: "@/app/api/reports/route", url: "http://localhost/api/reports" },
  { path: "@/app/api/tasks/route", url: "http://localhost/api/tasks" },
  { path: "@/app/api/touchpoints/route", url: "http://localhost/api/touchpoints" },
  { path: "@/app/api/candidates/route", url: "http://localhost/api/candidates" },
];

describe("auth guard", () => {
  let mongod: Awaited<ReturnType<typeof startTestDb>>["mongod"];
  let routes: RouteModule[] = [];
  let sessionToken = "";
  let sessionCookieName = "pr_session";

  beforeAll(async () => {
    ({ mongod } = await startTestDb());
    // Seed NOTHING: an empty DB is fine — the guard runs before any data.
    routes = [];
    for (const r of GET_ROUTES) {
      routes.push((await import(r.path)) as RouteModule);
    }
    // A valid session for the authenticated checks. lib/auth and
    // lib/models are imported dynamically too (see header comment).
    const { hashPassword, createSession } = await import("@/lib/auth");
    const { User } = await import("@/lib/models");
    const { SESSION_COOKIE } = await import("@/lib/constants");
    sessionCookieName = SESSION_COOKIE;
    const passwordHash = await hashPassword("guard-test-password");
    const user = await User.create({
      name: "Guard Test",
      email: "guard@example.com",
      passwordHash,
      role: "Member",
      isActive: true,
    });
    ({ token: sessionToken } = await createSession(String(user._id)));
  });

  afterAll(async () => {
    await stopTestDb(mongod);
  });

  describe("paused (AUTH_ENABLED unset — the default)", () => {
    beforeAll(() => {
      delete process.env.AUTH_ENABLED;
    });

    it.each(GET_ROUTES.map((r, i) => ({ ...r, index: i })))(
      "GET $url without any session returns 200",
      async ({ index, url }) => {
        const mod = routes[index];
        expect(mod.GET, `no GET handler in ${url}`).toBeTypeOf("function");
        const res = await mod.GET!(new NextRequest(url));
        expect(res.status).toBe(200);
      },
    );

    it("GET /api/requisitions without any session returns 200 with configured:true and an empty items list", async () => {
      const mod = (await import("@/app/api/requisitions/route")) as RouteModule;
      const res = await mod.GET!(new NextRequest("http://localhost/api/requisitions"));
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.configured).toBe(true);
      expect(body.items).toEqual([]);
    });

    // Runs last in this describe: creating a requisition must not run
    // before the empty-list check above.
    it("POST /api/requisitions without any session succeeds (201, not 401)", async () => {
      const mod = (await import("@/app/api/requisitions/route")) as RouteModule;
      expect(mod.POST).toBeTypeOf("function");
      const res = await mod.POST!(
        new NextRequest("http://localhost/api/requisitions", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ company: "X", role: "Y" }),
        }),
      );
      expect(res.status).toBe(201);
      const body = await res.json();
      expect(body.configured).toBe(true);
      expect(body.item.company).toBe("X");
    });
  });

  describe("enabled (AUTH_ENABLED=true)", () => {
    beforeAll(() => {
      process.env.AUTH_ENABLED = "true";
    });

    afterAll(() => {
      delete process.env.AUTH_ENABLED;
    });

    it.each(GET_ROUTES.map((r, i) => ({ ...r, index: i })))(
      "GET $url without auth returns 401",
      async ({ index, url }) => {
        const mod = routes[index];
        expect(mod.GET, `no GET handler in ${url}`).toBeTypeOf("function");
        const res = await mod.GET!(new NextRequest(url));
        expect(res.status).toBe(401);
      },
    );

    it("POST /api/requisitions without auth returns 401", async () => {
      const mod = (await import("@/app/api/requisitions/route")) as RouteModule;
      expect(mod.POST).toBeTypeOf("function");
      const res = await mod.POST!(
        new NextRequest("http://localhost/api/requisitions", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ company: "X", role: "Y" }),
        }),
      );
      expect(res.status).toBe(401);
    });

    it("GET /api/requisitions WITH a valid session returns 200 and configured:true", async () => {
      const mod = (await import("@/app/api/requisitions/route")) as RouteModule;
      const res = await mod.GET!(
        new NextRequest("http://localhost/api/requisitions", {
          headers: { cookie: `${sessionCookieName}=${sessionToken}` },
        }),
      );
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.configured).toBe(true);
      expect(Array.isArray(body.items)).toBe(true);
    });
  });
});
