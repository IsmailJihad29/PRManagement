import { NextRequest, NextResponse } from "next/server";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { Candidate, logActivity, notArchivedFilter } from "@/lib/models";
import { getAuth } from "@/lib/auth";
import {
  badRequest,
  mongooseError,
  ok,
  safeSearchRegex,
  unauthorized,
} from "@/lib/http";
import { candidateCreateSchema, parseJsonBody, zodIssues } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const user = await getAuth(req);
    if (!user) return unauthorized();
    const { searchParams } = new URL(req.url);
    const includeArchived = searchParams.get("includeArchived") === "true" && user.role === "Admin";
    const q: Record<string, unknown> = includeArchived ? {} : notArchivedFilter();
    const status = searchParams.get("status");
    const requisitionId = searchParams.get("requisitionId");
    const search = searchParams.get("search");
    if (status) q.status = status;
    if (requisitionId) q.requisitionId = requisitionId;
    if (search) {
      const rx = safeSearchRegex(search);
      q.$or = [{ name: rx }, { role: rx }, { email: rx }];
    }
    const items = await Candidate.find(q).sort({ updatedAt: -1 }).lean();
    return ok({ items });
  } catch (e) {
    return mongooseError(e, "GET /api/candidates");
  }
}

export async function POST(req: NextRequest) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const user = await getAuth(req);
    if (!user) return unauthorized();
    const body = await parseJsonBody(req);
    const parsed = candidateCreateSchema.safeParse(body);
    if (!parsed.success) {
      return badRequest("Check the form and try again.", zodIssues(parsed.error));
    }
    const item = await Candidate.create({ ...parsed.data, ownerId: user.id });
    await logActivity({
      action: `Added candidate ${parsed.data.name}`,
      eventType: "candidate.created",
      entityType: "candidate",
      entityId: String(item._id),
      entityLabel: parsed.data.name,
      actorId: user.id,
      actorName: user.name,
      relatedIds: { candidateId: item._id },
    });
    return ok({ item }, 201);
  } catch (e) {
    return mongooseError(e, "POST /api/candidates");
  }
}
