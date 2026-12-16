import { NextResponse, connection } from "next/server";
import { eq } from "drizzle-orm";

import { requireUser } from "@/lib/auth";
import { findAccessibleDocument, reviewAccess } from "@/lib/access";
import { aiService, AiServiceError } from "@/lib/ai-service";
import { db } from "@/lib/db";
import { documents } from "@/lib/db/schema";

function failure(error: unknown) {
  if (error instanceof AiServiceError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  throw error;
}

async function allowedToReview(user: Parameters<typeof reviewAccess>[0], id: string) {
  const [row] = await db.select({ allowed: reviewAccess(user) }).from(documents).where(eq(documents.id, id));
  return row?.allowed === true;
}

const forbidden = () => NextResponse.json({ error: "Department head or administrator required." }, { status: 403 });

// Extracted content units awaiting human review.
export async function GET(_request: Request, ctx: RouteContext<"/api/documents/[id]/review">) {
  await connection();

  const { user, error } = await requireUser();
  if (error) return error;

  const { id } = await ctx.params;
  const document = await findAccessibleDocument(user, id);
  if (!document) return NextResponse.json({ error: "Document not found." }, { status: 404 });

  if (document.status !== "indexed" && !(await allowedToReview(user, id))) return forbidden();
  try {
    return NextResponse.json(await aiService(`/documents/${id}/review`));
  } catch (err) {
    return failure(err);
  }
}

// Saves the reviewed content, approves it under the current user's name and starts indexing.
export async function POST(request: Request, ctx: RouteContext<"/api/documents/[id]/review">) {
  const { user, error } = await requireUser();
  if (error) return error;

  const { id } = await ctx.params;
  const document = await findAccessibleDocument(user, id);
  if (!document) return NextResponse.json({ error: "Document not found." }, { status: 404 });

  if (!(await allowedToReview(user, id))) return forbidden();
  if (document.status !== "pending_review") {
    return NextResponse.json({ error: "This document is not awaiting review." }, { status: 409 });
  }

  const body = await request.json().catch(() => null);
  const units = body?.units;

  if (
    !Array.isArray(units) ||
    !units.every((u) => typeof u?.unitId === "string" && typeof u?.content === "string")
  ) {
    return NextResponse.json({ error: "units must be [{ unitId, content }]." }, { status: 400 });
  }

  try {
    await aiService(`/documents/${id}/review`, {
      json: { reviewerName: user.name, units },
    });
  } catch (err) {
    return failure(err);
  }

  await db
    .update(documents)
    .set({ reviewedBy: user.id, reviewedAt: new Date() })
    .where(eq(documents.id, id));

  return NextResponse.json({ ok: true }, { status: 202 });
}
