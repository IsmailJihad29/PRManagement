import { NextRequest, NextResponse } from "next/server";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { Activity } from "@/lib/models";
import { getAuth } from "@/lib/auth";
import { mongooseError, ok, unauthorized } from "@/lib/http";

export const dynamic = "force-dynamic";

// Activity log — who did what, when (newest first).
// Filters: ?eventType=…&entityType=…&limit=… (limit defaults to 100, max 200).
export async function GET(req: NextRequest) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const user = await getAuth(req);
    if (!user) return unauthorized();
    const { searchParams } = new URL(req.url);
    const q: Record<string, unknown> = {};
    const eventType = searchParams.get("eventType");
    const entityType = searchParams.get("entityType");
    if (eventType) q.eventType = eventType;
    if (entityType) q.entityType = entityType;
    const limit = Math.min(Math.max(Number(searchParams.get("limit")) || 100, 1), 200);
    const items = await Activity.find(q).sort({ createdAt: -1 }).limit(limit).lean();
    return ok({ items });
  } catch (e) {
    return mongooseError(e, "GET /api/activity");
  }
}
