import { NextResponse, connection } from "next/server";
import { z } from "zod";
import { sql, and, eq } from "drizzle-orm";

import { requireUser } from "@/lib/auth";
import { findAccessibleDocument, reviewAccess } from "@/lib/access";
import { aiService, AiServiceError } from "@/lib/ai-service";
import { db } from "@/lib/db";
import { documents } from "@/lib/db/schema";

function failure(error: unknown) {
  if (error instanceof AiServiceError) {
    return NextResponse.json(
      { error: error.message },
      { status: error.status },
    );
  }
  throw error;
}

async function allowedToReview(
  user: Parameters<typeof reviewAccess>[0],
  id: string,
) {
  const [row] = await db
    .select({ allowed: reviewAccess(user) })
    .from(documents)
    .where(eq(documents.id, id));
  return row?.allowed === true;
}

const forbidden = () =>
  NextResponse.json(
    { error: "لا تملك صلاحية اعتماد هذا الإصدار." },
    { status: 403 },
  );

// Extracted content units awaiting human review.
export async function GET(
  _request: Request,
  ctx: RouteContext<"/api/documents/[id]/review">,
) {
  await connection();

  const { user, error } = await requireUser();
  if (error) return error;

  const { id } = await ctx.params;
  const document = await findAccessibleDocument(user, id);
  if (!document)
    return NextResponse.json({ error: "Document not found." }, { status: 404 });

  if (
    !(
      document.status === "indexed" &&
      document.reviewedBy &&
      document.reviewedAt
    ) &&
    !(await allowedToReview(user, id))
  )
    return forbidden();
  try {
    const result = await aiService<{ units: unknown[] }>(
      `/documents/${id}/review`,
    );
    if (document.status !== "pending_review") return NextResponse.json(result);
    return NextResponse.json(
      { ...result, ...(await personal(user.id, id)) },
      { headers: { "cache-control": "private, no-store" } },
    );
  } catch (err) {
    return failure(err);
  }
}

// Saves the reviewed content, approves it under the current user's name and starts indexing.
export async function POST(
  request: Request,
  ctx: RouteContext<"/api/documents/[id]/review">,
) {
  const { user, error } = await requireUser();
  if (error) return error;

  const { id } = await ctx.params;
  const document = await findAccessibleDocument(user, id);
  if (!document)
    return NextResponse.json({ error: "Document not found." }, { status: 404 });

  if (!(await allowedToReview(user, id))) return forbidden();
  if (document.status !== "pending_review") {
    return NextResponse.json(
      { error: "This document is not awaiting review." },
      { status: 409 },
    );
  }

  const body = await request.json().catch(() => null);
  const draft = await personal(user.id, id);
  if (!body || body.version !== draft.version) return conflict();
  type Unit = {
    editable: boolean;
    content: string;
    unitId: string;
    draftHash: string;
  };
  let current;
  try {
    current = await aiService<{ units: Unit[] }>(`/documents/${id}/review`);
  } catch (e) {
    return failure(e);
  }
  const units = current.units
    .filter((u) => u.editable)
    .map((u) => ({
      unitId: u.unitId,
      baseHash: u.draftHash,
      content: draft.edits[u.unitId] ?? u.content,
    }));
  if (
    !units.length ||
    !Array.isArray(body.units) ||
    units.length !== body.units.length ||
    units.some(
      (u, i) =>
        u.unitId !== body.units[i]?.unitId ||
        u.baseHash !== body.units[i]?.baseHash ||
        u.content !== body.units[i]?.content,
    )
  )
    return conflict();

  // Claim this draft once so simultaneous reviewers cannot overwrite each other.
  // Lock in the same order as a save. ON CONFLICT checks even a first save
  // committed while this statement was waiting for the document lock.
  const claim = await db.execute(sql`with eligible as (
    select id from documents where id=${id} and status='pending_review' and ${reviewAccess(user)} for update
  ), checked as (
    insert into review_drafts(user_id,document_id,edits)
    select ${user.id},id,'{}'::jsonb from eligible
    on conflict(user_id,document_id) do update set edits=review_drafts.edits
    where (case when review_drafts.edits<>'{}'::jsonb then review_drafts.updated_at::text end)
        is not distinct from ${draft.version}::text
    returning document_id
  ) update documents set status='indexing' from checked
    where documents.id=checked.document_id and documents.status='pending_review' returning documents.id`);
  if (!claim.rows.length)
    return NextResponse.json(
      { error: "Review already in progress." },
      { status: 409 },
    );
  try {
    await aiService(`/documents/${id}/review`, {
      json: { reviewerName: user.name, units },
    });
  } catch (err) {
    await db
      .update(documents)
      .set({ status: "pending_review" })
      .where(and(eq(documents.id, id), eq(documents.status, "indexing")));
    return failure(err);
  }

  await db
    .update(documents)
    .set({ reviewedBy: user.id, reviewedAt: new Date() })
    .where(eq(documents.id, id));

  return NextResponse.json({ ok: true }, { status: 202 });
}
const conflict = () =>
  NextResponse.json(
    {
      error:
        "تغيّرت المسودة. انسخ تعديلك ثم أعد التحميل. Draft changed. Copy your edit and reload.",
    },
    { status: 409 },
  );
async function personal(uid: string, id: string) {
  const result = await db.execute<{
    edits: Record<string, string>;
    version: string;
  }>(
    sql`select edits,case when edits<>'{}'::jsonb then updated_at::text end as version from review_drafts where user_id=${uid} and document_id=${id}`,
  );
  return result.rows[0] ?? { edits: {}, version: null };
}
const visualInput = z.object({
  unitId: z.string().min(1).max(256),
  baseHash: z.string().regex(/^[0-9a-f]{64}$/),
  version: z.string().max(80).nullable(),
  expectedDraftHash: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
  action: z.object({ kind: z.string() }).passthrough(),
});
export async function PATCH(
  request: Request,
  ctx: RouteContext<"/api/documents/[id]/review">,
) {
  const { user, error } = await requireUser();
  if (error) return error;
  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success || !(await allowedToReview(user, id)))
    return forbidden();
  const document = await findAccessibleDocument(user, id);
  if (document?.status !== "pending_review") return conflict();
  const parsed = visualInput.safeParse(await request.json().catch(() => null));
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid edit" }, { status: 400 });
  const input = parsed.data;
  const { edits, version } = await personal(user.id, id);
  const draft = Object.hasOwn(edits, input.unitId)
    ? edits[input.unitId]
    : undefined;
  if (
    version !== input.version ||
    (input.action.kind !== "read" && !input.expectedDraftHash)
  )
    return conflict();
  try {
    const view = await aiService<{ content: string; draftHash: string }>(
      `/documents/${id}/tables`,
      { json: { ...input, draft, reviewerId: user.id } },
    );
    if (input.action.kind === "read")
      return NextResponse.json({ ...view, version });
    const next = JSON.stringify({ ...edits, [input.unitId]: view.content });
    if (next.length > 2000000)
      return NextResponse.json(
        { error: "المسودة كبيرة جدًا. Draft size limit exceeded." },
        { status: 413 },
      );
    const result = await db.execute(sql`with eligible as (
 select id from documents where id=${id} and status='pending_review' and ${reviewAccess(user)} for update)
 insert into review_drafts(user_id,document_id,edits)
 select ${user.id},id,${next}::jsonb from eligible
 on conflict(user_id,document_id) do update set edits=excluded.edits,updated_at=clock_timestamp()
 where (case when review_drafts.edits<>'{}'::jsonb then review_drafts.updated_at::text end) is not distinct from ${version}::text returning updated_at::text as version`);
    if (!result.rows.length) return conflict();
    return NextResponse.json({ ...view, version: result.rows[0].version });
  } catch (e) {
    return failure(e);
  }
}
