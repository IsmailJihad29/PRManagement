import { NextRequest, NextResponse } from "next/server";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { getAuth, clearSessionCookie, deleteSessionByToken, SESSION_COOKIE } from "@/lib/auth";
import { isAuthEnabled } from "@/lib/auth/config";
import { logActivity } from "@/lib/models";

export const dynamic = "force-dynamic";

// POST /api/auth/logout — delete the session and clear the cookie.
// PAUSED: no-op ok — there is no session to clear.
export async function POST(req: NextRequest) {
  if (!isAuthEnabled()) {
    return NextResponse.json({ configured: true, ok: true });
  }
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const token = req.cookies.get(SESSION_COOKIE)?.value;
    const user = await getAuth(req);
    if (token) await deleteSessionByToken(token);
    clearSessionCookie();
    if (user) {
      await logActivity({
        action: `${user.name} signed out`,
        eventType: "auth.logout",
        entityType: "user",
        entityId: user.id,
        entityLabel: user.email,
        actorId: user.id,
        actorName: user.name,
      });
    }
    return NextResponse.json({ configured: true, ok: true });
  } catch (e) {
    console.error("[API] /api/auth/logout:", e);
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
}
