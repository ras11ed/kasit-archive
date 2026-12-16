import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";

import { requireUser } from "@/lib/auth";
import { aiConfigured, aiUnavailable } from "@/lib/ai-service";
import { findAccessibleDocument, reviewAccess } from "@/lib/access";
import { db } from "@/lib/db";
import { documents } from "@/lib/db/schema";
import { readStoredFile, startProcessing } from "@/lib/processing";

// Retries extraction for a document whose processing failed.
export async function POST(_request: Request, ctx: RouteContext<"/api/documents/[id]/process">) {
  const { user, error } = await requireUser();
  if (error) return error;
  if (!aiConfigured) return NextResponse.json({ error: aiUnavailable }, { status: 503 });

  const { id } = await ctx.params;
  const document = await findAccessibleDocument(user, id);
  if (!document) return NextResponse.json({ error: "Document not found." }, { status: 404 });

  if (document.status !== "failed") {
    return NextResponse.json({ error: "Only failed documents can be reprocessed." }, { status: 409 });
  }

  const { data } = await readStoredFile(document.storagePath);
  const [claim] = await db
    .update(documents)
    .set({ status: "processing", processingError: null })
    .where(and(eq(documents.id, id),eq(documents.status,"failed"),reviewAccess(user)))
    .returning({id:documents.id});
  if (!claim) return NextResponse.json({error:"Retry unavailable."},{status:409});

  await startProcessing(id, document.fileName, data);

  return NextResponse.json({ ok: true }, { status: 202 });
}
