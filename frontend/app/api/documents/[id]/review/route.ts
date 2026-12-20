import { replacementKey } from "@/lib/ocr-recovery";
import { approvedSnapshot } from "@/lib/storage/approved";
import { emptyPages } from "@/lib/extraction";
import { NextResponse, connection } from "next/server";
import { z } from "zod";
import { sql, and, eq } from "drizzle-orm";

import { requireUser } from "@/lib/auth";
import { findAccessibleDocument, reviewAccess, UUID } from "@/lib/access";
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

// Cancel one unpublished upload. A withdrawal would hide the entire series.
export async function DELETE(
  request: Request,
  ctx: RouteContext<"/api/documents/[id]/review">,
) {
  const { user, error } = await requireUser();
  if (error) return error;
  const { id } = await ctx.params;
  const input = z.object({
    cancelUpload: z.literal(true),
    version: z.string().max(80).nullable(),
  }).strict().safeParse(await request.json().catch(() => null));
  if (!UUID.test(id) || !input.success)
    return NextResponse.json({ error: "Invalid cancellation." }, { status: 400 });

  // Approval and OCR also claim the pending row. Only one transition can win.
  // Enqueue storage cleanup in the same statement, never deleting a shared original.
  const result = await db.execute(sql`
    with removed as (
      delete from documents
      where id=${id}::uuid and uploaded_by=${user.id}::uuid
        and status='pending_review' and reviewed_by is null and reviewed_at is null
        and ${reviewAccess(user)}
        and not exists (select from documents newer where newer.archive_id=documents.archive_id
                        and newer.revision>documents.revision)
        and not exists (select from archive_events where document_id=documents.id)
        and not exists (select from workspace_links where document_id=documents.id)
        and not exists (select from review_drafts where document_id=documents.id
                        and user_id<>${user.id}::uuid and edits<>'{}'::jsonb)
        and (select updated_at::text from review_drafts where document_id=documents.id
             and user_id=${user.id}::uuid and edits<>'{}'::jsonb)
             is not distinct from ${input.data.version}::text
      returning id, storage_path
    )
    insert into archive_cleanup(document_id,storage_key)
    select r.id,case when not exists (
      select from documents d where d.id<>r.id and d.storage_path=r.storage_path
    ) then r.storage_path end
    from removed r returning document_id
  `);
  if (!result.rows.length)
    return NextResponse.json({ error: "Upload no longer cancellable." }, { status: 409 });
  // The worker also drains outstanding jobs periodically if this request fails.
  await aiService("/archive/cleanup", { method: "POST" }).catch(() => null);
  return NextResponse.json({ cancelled: true });
}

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
  const recovery = async () => {
    if (
      document.status !== "pending_review" ||
      document.reviewedBy ||
      document.reviewedAt ||
      !/\.pdf$/i.test(document.fileName)
    )
      return false;
    const { rows } =
      await db.execute(sql`select 1 from documents d where d.id=${id} and d.status='pending_review'
      and not exists(select from review_drafts where document_id=d.id and edits<>'{}'::jsonb)
      and not exists(select from documents prev where prev.archive_id=d.archive_id and prev.revision<d.revision and prev.storage_path=d.storage_path)`);
    return rows.length > 0;
  };
  try {
    const result = await aiService<{
      units: { unitId: string; content: string }[];
    }>(`/documents/${id}/review`);
    if (document.status !== "pending_review") return NextResponse.json(result);
    const [canRecover, draft] = await Promise.all([
      recovery(),
      personal(user.id, id),
    ]);
    const retryInfo = {
      canRecover,
      replaceKey: canRecover ? replacementKey(id, result.units) : undefined,
    };
    if (new URL(_request.url).searchParams.get("summary") === "1") {
      const { edits } = draft;
      return NextResponse.json(
        {
          ...retryInfo,
          total: result.units.length,
          blank: emptyPages(result.units, edits).length,
        },
        { headers: { "cache-control": "private, no-store" } },
      );
    }
    return NextResponse.json(
      { ...result, ...retryInfo, ...draft },
      { headers: { "cache-control": "private, no-store" } },
    );
  } catch (err) {
    if (document.status === "indexed" && document.reviewedBy && document.reviewedAt &&
        err instanceof AiServiceError && (err.status === 404 || err.status >= 500)) {
      const units = await approvedSnapshot(document.id, document.contentHash).catch(() => null);
      const headers = { "cache-control": "private, no-store" };
      return units
        ? NextResponse.json({ units }, { headers })
        : NextResponse.json({ error: "Approved copy unavailable." }, { status: 503, headers });
    }
    if (
      err instanceof AiServiceError &&
      err.status === 404 &&
      err.message.includes("No extraction result") &&
      document.status === "pending_review" &&
      /\.pdf$/i.test(document.fileName) &&
      !document.reviewedAt &&
      !document.reviewedBy
    ) {
      return NextResponse.json(
        {
          units: [],
          missing: true,
          canRecover: await recovery(),
          ...(await personal(user.id, id)),
        },
        { headers: { "cache-control": "private, no-store" } },
      );
    }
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
  const blanks = emptyPages(current.units, draft.edits);
  if (blanks.length === current.units.length) {
    return NextResponse.json(
      { error: "لا يمكن اعتماد مستند فارغ. Cannot approve an empty document." },
      { status: 422 },
    );
  }
  if (
    /\.pdf$/i.test(document.fileName) &&
    blanks.length &&
    JSON.stringify(body.confirmedBlankPages) !== JSON.stringify(blanks)
  ) {
    return NextResponse.json(
      {
        error:
          "تحقق من الصفحات الفارغة في الأصل. Verify blank pages against the original.",
      },
      { status: 422 },
    );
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
