import { NextResponse, connection } from "next/server";

import { requireUser } from "@/lib/auth";
import { findAccessibleDocument } from "@/lib/access";
import { readStoredFile } from "@/lib/processing";

// Streams the original upload from R2 (inline, so PDFs and images preview in the browser).
export async function GET(_request: Request, ctx: RouteContext<"/api/documents/[id]/file">) {
  await connection();

  const { user, error } = await requireUser();
  if (error) return error;

  const { id } = await ctx.params;
  const document = await findAccessibleDocument(user, id);
  if (!document) return NextResponse.json({ error: "Document not found." }, { status: 404 });

  const { data } = await readStoredFile(document.storagePath);

  return new NextResponse(Buffer.from(data), {
    headers: {
      "content-type": document.fileType,
      "content-disposition": `inline; filename*=UTF-8''${encodeURIComponent(document.fileName)}`,
      "cache-control": "private, max-age=300",
      "x-content-type-options": "nosniff",
    },
  });
}
