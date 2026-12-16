import { NextResponse, connection } from "next/server";
import { eq } from "drizzle-orm";

import { requireUser } from "@/lib/auth";
import { documentAccess, UUID, reviewAccess } from "@/lib/access";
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
  if (!UUID.test(id)) return NextResponse.json({ error: "Document not found." }, { status: 404 });
  const rows = await db
    .select({
      document: documents,
      canReview: reviewAccess(user),
      uploadedBy: uploaders.name,
      reviewedBy: reviewers.name,
      program: { id: academicPrograms.id, name: academicPrograms.name },
    })
    .from(documents)
    .innerJoin(uploaders, eq(uploaders.id, documents.uploadedBy))
    .leftJoin(reviewers, eq(reviewers.id, documents.reviewedBy))
    .leftJoin(documentPrograms, eq(documentPrograms.documentId, documents.id))
    .leftJoin(academicPrograms, eq(academicPrograms.id, documentPrograms.programId))
    .where(documentAccess(user, id));

  if (!rows.length) return NextResponse.json({ error: "Document not found." }, { status: 404 });
  const { document, uploadedBy, reviewedBy } = rows[0];
  const programs = rows.flatMap(row => row.program ? [row.program] : []);

  return NextResponse.json({
    document: {
      id: document.id,
      canReview: rows[0].canReview,
      fileName: document.fileName,
      fileType: document.fileType,
      fileSize: document.fileSize,
      status: document.status,
      processingError: document.processingError,
      createdAt: document.createdAt,
      reviewedAt: document.reviewedAt,
      uploadedBy,
      reviewedBy,
      programs,
    },
  });
}
