import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import {
  aiConfigured,
  aiUnavailable,
  aiService,
  AiServiceError,
} from "@/lib/ai-service";
import { findAccessibleDocument, reviewAccess } from "@/lib/access";
import { db } from "@/lib/db";
import { documents } from "@/lib/db/schema";
import { readStoredFile, startProcessing } from "@/lib/processing";
import { replacementKey } from "@/lib/ocr-recovery";

const retry = z
  .object({
    pdfMode: z.enum(["missing_text", "native_only", "all_pages"]).optional(),
    recover: z.boolean().optional(),
    replaceKey: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
  })
  .strict();
const fail = (error: string, status = 409) =>
  NextResponse.json({ error }, { status });
export async function POST(
  request: Request,
  ctx: RouteContext<"/api/documents/[id]/process">,
) {
  const { user, error } = await requireUser();
  if (error) return error;
  const { id } = await ctx.params;
  const doc = await findAccessibleDocument(user, id);
  if (!doc) return fail("Document not found.", 404);
  const body = retry.safeParse(
    request.body ? await request.json().catch(() => null) : {},
  );
  if (!body.success) return fail("Invalid retry options.", 400);
  const { pdfMode, recover } = body.data;
  const pdf = /\.pdf$/i.test(doc.fileName);
  const stale = () =>
    fail(
      "تغيّرت حالة الملف أو توجد مسودة محفوظة. حدّث الصفحة. Status changed or a saved draft exists.",
    );
  if (recover) {
    if (
      !pdf ||
      doc.reviewedAt ||
      doc.reviewedBy ||
      doc.status !== "pending_review" ||
      pdfMode !== "all_pages"
    )
      return stale();
  } else if (doc.status !== "failed" || (!pdf && pdfMode)) return stale();
  const [access] = await db
    .select({
      allowed: reviewAccess(user),
      generation: sql<string>`xmin::text`,
    })
    .from(documents)
    .where(eq(documents.id, id));
  if (!access?.allowed)
    return fail("لا تملك صلاحية إعادة المعالجة. Access denied.", 403);
  if (!aiConfigured) return fail(aiUnavailable, 503);
  if (recover) {
    try {
      const result = await aiService<{
        units: { unitId: string; content: string }[];
      }>(`/documents/${id}/review`);
      if (replacementKey(id, result.units) !== body.data.replaceKey)
        return stale();
    } catch (e) {
      if (!(
        e instanceof AiServiceError &&
        e.status === 404 &&
        !body.data.replaceKey &&
        e.message.includes("No extraction result")
      ))
        return fail(
          "تعذّر التحقق من الاستخراج. Could not verify the extraction.",
          503,
        );
    }
  }
  let data: Uint8Array;
  try {
    ({ data } = await readStoredFile(doc.storagePath));
  } catch {
    return fail("تعذّر قراءة الأصل. Original unavailable.", 503);
  }
  if (
    data.length !== doc.fileSize ||
    (doc.contentHash &&
      createHash("sha256").update(data).digest("hex") !== doc.contentHash)
  )
    return fail("تعذّر التحقق من الملف الأصلي. Original file mismatch.");
  // The first statement waits for concurrent saves. A fresh snapshot in the
  // second statement sees even a first draft committed while waiting.
  const [, claims] = await db.batch([
    db
      .select({ id: documents.id })
      .from(documents)
      .where(eq(documents.id, id))
      .for("update"),
    db
      .update(documents)
      .set({ status: "processing", processingError: null })
      .where(
        and(
          eq(documents.id, id),
          eq(documents.status, doc.status),
          reviewAccess(user),
          sql`documents.xmin::text=${access.generation}`,
          recover
            ? and(
                isNull(documents.reviewedAt),
                isNull(documents.reviewedBy),
                sql`not exists(select from documents prev where prev.archive_id=documents.archive_id and prev.revision<documents.revision and prev.storage_path=documents.storage_path)`,
              )
            : undefined,
          sql`not exists(select from review_drafts where document_id=documents.id and edits<>'{}'::jsonb)`,
        ),
      )
      .returning({ id: documents.id }),
  ]);
  if (!claims.length) return stale();
  const started = await startProcessing(id, doc.fileName, data, pdfMode);
  if (started === false)
    return fail(
      "لم تبدأ المعالجة. راجع حالة المستند وأعد المحاولة. Processing could not start.",
      503,
    );
  return NextResponse.json({ ok: true }, { status: 202 });
}
