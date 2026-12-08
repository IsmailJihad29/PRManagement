import { NextRequest, NextResponse } from "next/server";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { Touchpoint, logActivity } from "@/lib/models";
import { getAuth } from "@/lib/auth";
import { forbidden, mongooseError, notFound, ok, unauthorized } from "@/lib/http";

export const dynamic = "force-dynamic";

// POST /api/touchpoints/[id]/restore — Admin only.
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const user = await getAuth(req);
    if (!user) return unauthorized();
    if (user.role !== "Admin") return forbidden("Only an Admin can restore a note.");
    const item = await Touchpoint.findByIdAndUpdate(params.id, { archivedAt: null }, { new: true });
    if (!item) return notFound();
    await logActivity({
      action: `Restored ${item.type} note`,
      eventType: "touchpoint.created",
      entityType: "touchpoint",
      entityId: params.id,
      actorId: user.id,
      actorName: user.name,
      relatedIds: {
        requisitionId: item.requisitionId,
        personId: item.personId,
        companyId: item.companyId,
      },
    });
    return ok({ item });
  } catch (e) {
    return mongooseError(e, "POST /api/touchpoints/[id]/restore");
  }
}
