import { NextRequest, NextResponse } from "next/server";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { getAuth } from "@/lib/auth";
import { isAuthEnabled } from "@/lib/auth/config";

export const dynamic = "force-dynamic";

// GET /api/auth/me — who is signed in right now.
// Enabled: 401 when not signed in (the dashboard redirects to /login).
// Paused: returns the synthetic paused Admin + authEnabled:false, so the
// dashboard knows auth is off and hides the sign-in/Users UI.
export async function GET(req: NextRequest) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const user = await getAuth(req);
    if (!user) return NextResponse.json({ error: "Please sign in to continue." }, { status: 401 });
    return NextResponse.json({ configured: true, user, authEnabled: isAuthEnabled() });
  } catch (e) {
    console.error("[API] /api/auth/me:", e);
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
}
