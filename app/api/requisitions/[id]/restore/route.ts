import { NextRequest, NextResponse } from "next/server";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { Requisition, logActivity } from "@/lib/models";
import { getAuth } from "@/lib/auth";
import { forbidden, mongooseError, notFound, ok, unauthorized } from "@/lib/http";

export const dynamic = "force-dynamic";

// POST /api/requisitions/[id]/restore — Admin only. Un-archives a
// requisition (and keeps its touchpoints, which were never deleted).
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const user = await getAuth(req);
    if (!user) return unauthorized();
    if (user.role !== "Admin") return forbidden("Only an Admin can restore a requisition.");
    const item = await Requisition.findByIdAndUpdate(
      params.id,
      { archivedAt: null },
      { new: true }
    );
    if (!item) return notFound();
    await logActivity({
      action: `Restored requisition ${item.company} · ${item.role}`,
      eventType: "requisition.restored",
      entityType: "requisition",
      entityId: params.id,
      entityLabel: `${item.company} · ${item.role}`,
      actorId: user.id,
      actorName: user.name,
      relatedIds: { requisitionId: item._id },
    });
    return ok({ item });
  } catch (e) {
    return mongooseError(e, "POST /api/requisitions/[id]/restore");
  }
}
