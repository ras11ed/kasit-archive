import { NextResponse, connection } from "next/server";
import { eq } from "drizzle-orm";

import { requireUser } from "@/lib/auth";
import { findAccessibleDocument } from "@/lib/access";
import { db } from "@/lib/db";
import { alias } from "drizzle-orm/pg-core";
import { academicPrograms, documentPrograms, documents, users } from "@/lib/db/schema";

const uploaders = alias(users, "uploaders");
const reviewers = alias(users, "reviewers");

export async function GET(_request: Request, ctx: RouteContext<"/api/documents/[id]">) {
  await connection();

  const { user, error } = await requireUser();
  if (error) return error;

  const { id } = await ctx.params;
  const document = await findAccessibleDocument(user, id);
  if (!document) return NextResponse.json({ error: "Document not found." }, { status: 404 });

  const programs = await db
    .select({ id: academicPrograms.id, name: academicPrograms.name })
    .from(documentPrograms)
    .innerJoin(academicPrograms, eq(academicPrograms.id, documentPrograms.programId))
    .where(eq(documentPrograms.documentId, id));

  const [names] = await db
    .select({ uploadedBy: uploaders.name, reviewedBy: reviewers.name })
    .from(documents)
    .innerJoin(uploaders, eq(uploaders.id, documents.uploadedBy))
    .leftJoin(reviewers, eq(reviewers.id, documents.reviewedBy))
    .where(eq(documents.id, id));

  return NextResponse.json({
    document: {
      id: document.id,
      fileName: document.fileName,
      fileType: document.fileType,
      fileSize: document.fileSize,
      status: document.status,
      processingError: document.processingError,
      createdAt: document.createdAt,
      reviewedAt: document.reviewedAt,
      ...names,
      programs,
    },
  });
}
