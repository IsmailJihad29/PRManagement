import { NextRequest, NextResponse } from "next/server";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { getAuth } from "@/lib/auth";
import { createSubmission, listSubmissions } from "@/lib/submissions";
import { badRequest, mongooseError, ok, unauthorized } from "@/lib/http";
import { parseJsonBody, submissionCreateSchema, zodIssues } from "@/lib/validation";

export const dynamic = "force-dynamic";

// GET /api/candidates/[id]/submissions — all submissions for one candidate.
// POST /api/candidates/[id]/submissions — create one (candidateId comes
// from the URL, not the body).
export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const user = await getAuth(req);
    if (!user) return unauthorized();
    const items = await listSubmissions({ candidateId: params.id });
    return ok({ items });
  } catch (e) {
    return mongooseError(e, "GET /api/candidates/[id]/submissions");
  }
}

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const user = await getAuth(req);
    if (!user) return unauthorized();
    const body = await parseJsonBody(req);
    const parsed = submissionCreateSchema.safeParse({ ...(body as object), candidateId: params.id });
    if (!parsed.success) {
      return badRequest("Check the form and try again.", zodIssues(parsed.error));
    }
    const item = await createSubmission(parsed.data, user);
    return ok({ item }, 201);
  } catch (e) {
    const statusCode = (e as { statusCode?: number }).statusCode;
    if (statusCode === 404) return NextResponse.json({ error: (e as Error).message }, { status: 404 });
    if (statusCode === 409) return NextResponse.json({ error: (e as Error).message }, { status: 409 });
    return mongooseError(e, "POST /api/candidates/[id]/submissions");
  }
}
