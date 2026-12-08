import { NextRequest, NextResponse } from "next/server";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { Person, logActivity } from "@/lib/models";
import { getAuth } from "@/lib/auth";
import { forbidden, mongooseError, notFound, ok, unauthorized } from "@/lib/http";

export const dynamic = "force-dynamic";

// POST /api/people/[id]/restore — Admin only.
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const user = await getAuth(req);
    if (!user) return unauthorized();
    if (user.role !== "Admin") return forbidden("Only an Admin can restore a contact.");
    const item = await Person.findByIdAndUpdate(params.id, { archivedAt: null }, { new: true });
    if (!item) return notFound();
    await logActivity({
      action: `Restored contact ${item.name} (${item.company})`,
      eventType: "person.updated",
      entityType: "person",
      entityId: params.id,
      entityLabel: `${item.name} · ${item.company}`,
      actorId: user.id,
      actorName: user.name,
      relatedIds: { personId: item._id },
    });
    return ok({ item });
  } catch (e) {
    return mongooseError(e, "POST /api/people/[id]/restore");
  }
}
