import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import mongoose from "mongoose";
import { startTestDb, stopTestDb, clearDb } from "./helpers";
import { hashPassword, verifyPassword, createSession, getAuth, deleteSessionByToken } from "@/lib/auth";
import { User, Session } from "@/lib/models";
import { SESSION_COOKIE } from "@/lib/constants";

describe("auth — password hashing & sessions", () => {
  let mongod: Awaited<ReturnType<typeof startTestDb>>["mongod"];

  beforeAll(async () => {
    // The getAuth-null tests below only hold when auth is ENABLED:
    // when paused, getAuth returns a synthetic Admin instead of null.
    // (isAuthEnabled reads the env at call time, so setting it here
    // covers every test in this file.)
    process.env.AUTH_ENABLED = "true";
    ({ mongod } = await startTestDb());
  });

  afterAll(async () => {
    delete process.env.AUTH_ENABLED;
    await stopTestDb(mongod);
  });

  beforeEach(async () => {
    await clearDb();
  });

  function authedRequest(token: string): NextRequest {
    return new NextRequest("http://localhost/api/x", {
      headers: { cookie: `${SESSION_COOKIE}=${token}` },
    });
  }

  async function makeUser(overrides: Record<string, unknown> = {}) {
    const passwordHash = await hashPassword("correct-horse-battery");
    return User.create({
      name: "Test User",
      email: "test@example.com",
      passwordHash,
      role: "Member",
      isActive: true,
      ...overrides,
    });
  }

  it("hashPassword returns a bcrypt hash, not the plaintext", async () => {
    const hash = await hashPassword("s3cret-password");
    expect(hash).not.toBe("s3cret-password");
    expect(hash).toMatch(/^\$2[ab]\$/);
  });

  it("verifyPassword accepts the right password and rejects a wrong one", async () => {
    const hash = await hashPassword("s3cret-password");
    await expect(verifyPassword("s3cret-password", hash)).resolves.toBe(true);
    await expect(verifyPassword("wrong-password", hash)).resolves.toBe(false);
  });

  it("two hashes of the same password differ (salt)", async () => {
    const a = await hashPassword("same-password");
    const b = await hashPassword("same-password");
    expect(a).not.toBe(b);
    // Both still verify.
    await expect(verifyPassword("same-password", a)).resolves.toBe(true);
    await expect(verifyPassword("same-password", b)).resolves.toBe(true);
  });

  it("createSession + getAuth returns the user for a valid session cookie", async () => {
    const user = await makeUser();
    const { token } = await createSession(String(user._id));
    const auth = await getAuth(authedRequest(token));
    expect(auth).not.toBeNull();
    expect(auth!.id).toBe(String(user._id));
    expect(auth!.name).toBe("Test User");
    expect(auth!.email).toBe("test@example.com");
    expect(auth!.role).toBe("Member");
    // The public session user never carries the password hash.
    expect(auth).not.toHaveProperty("passwordHash");
  });

  it("getAuth returns null for an unknown token", async () => {
    const auth = await getAuth(authedRequest("this-token-was-never-issued"));
    expect(auth).toBeNull();
  });

  it("getAuth returns null for an expired session", async () => {
    const user = await makeUser();
    const { token } = await createSession(String(user._id));
    // Backdate the session past its expiry in the DB.
    await Session.updateOne(
      { userId: user._id },
      { $set: { expiresAt: new Date(Date.now() - 1000) } },
    );
    const auth = await getAuth(authedRequest(token));
    expect(auth).toBeNull();
  });

  it("getAuth returns null for a deactivated user", async () => {
    const user = await makeUser();
    const { token } = await createSession(String(user._id));
    await User.updateOne({ _id: user._id }, { $set: { isActive: false } });
    const auth = await getAuth(authedRequest(token));
    expect(auth).toBeNull();
  });

  it("deleteSessionByToken removes the session so getAuth returns null", async () => {
    const user = await makeUser();
    const { token } = await createSession(String(user._id));
    await expect(getAuth(authedRequest(token))).resolves.not.toBeNull();
    await deleteSessionByToken(token);
    await expect(getAuth(authedRequest(token))).resolves.toBeNull();
    expect(await Session.countDocuments({ userId: user._id })).toBe(0);
  });

  it("getAuth returns null when there is no session cookie at all", async () => {
    const req = new NextRequest("http://localhost/api/x");
    await expect(getAuth(req)).resolves.toBeNull();
  });

  it("getAuth returns the synthetic paused Admin when AUTH_ENABLED is unset", async () => {
    delete process.env.AUTH_ENABLED;
    try {
      // No cookie at all — still an Admin, without touching the DB.
      const req = new NextRequest("http://localhost/api/x");
      const auth = await getAuth(req);
      expect(auth).toEqual({ id: "000000000000000000000000", name: "Admin", email: "", role: "Admin" });
    } finally {
      process.env.AUTH_ENABLED = "true";
    }
  });
});
