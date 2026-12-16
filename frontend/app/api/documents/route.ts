import { NextResponse, connection } from "next/server";
import { and, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import { requireUser } from "@/lib/auth";
import { isAdmin, UUID, reviewAccess } from "@/lib/access";
import { db } from "@/lib/db";
import {
  academicPrograms,
  documentPrograms,
  documents,
  documentStatusEnum,
  users,
  userPrograms,
} from "@/lib/db/schema";

const reviewers = alias(users, "reviewers");

type Status = (typeof documentStatusEnum.enumValues)[number];

// Documents in the user's programs (all documents for administrators).
// Optional filters: ?status=pending_review&programId=<uuid>
export async function GET(request: Request) {
  await connection();

  const { user, error } = await requireUser();
  if (error) return error;

  const params = new URL(request.url).searchParams;
  const status = params.get("status");
  const programId = params.get("programId");

  if (programId && !UUID.test(programId)) {
    return NextResponse.json({ error: "Invalid program ID." }, { status: 400 });
  }
  const filters: SQL[] = [];
  if (!isAdmin(user)) filters.push(inArray(documentPrograms.programId,
    db.select({ id: userPrograms.programId }).from(userPrograms).where(eq(userPrograms.userId, user.id))
  ));
  if (params.get("view") === "review") filters.push(reviewAccess(user));
  if (programId) filters.push(eq(documentPrograms.programId, programId));
  if (status && (documentStatusEnum.enumValues as readonly string[]).includes(status)) {
    filters.push(eq(documents.status, status as Status));
  }

  if (params.get("view") === "picker") {
    const rows = await db
      .select({ id: documents.id, fileName: documents.fileName, status: documents.status })
      .from(documents)
      .innerJoin(documentPrograms, eq(documentPrograms.documentId, documents.id))
      .where(and(...filters))
      .groupBy(documents.id)
      .orderBy(desc(documents.createdAt))
      .limit(500);
    return NextResponse.json({ documents: rows });
  }

  const rows = await db
    .select({
      id: documents.id,
      fileName: documents.fileName,
      canReview: reviewAccess(user),
      fileType: documents.fileType,
      fileSize: documents.fileSize,
      status: documents.status,
      processingError: documents.processingError,
      createdAt: documents.createdAt,
      reviewedAt: documents.reviewedAt,
      programIds: sql<string[]>`json_agg(${academicPrograms.id})`,
      programId: sql<string | null>`CASE WHEN count(*) = 1 THEN (array_agg(${academicPrograms.id}))[1] END`,
      programName: sql<string>`string_agg(${academicPrograms.name}, ' · ' ORDER BY ${academicPrograms.name})`,
      uploadedBy: users.name,
      reviewedBy: reviewers.name,
    })
    .from(documents)
    .innerJoin(documentPrograms, eq(documentPrograms.documentId, documents.id))
    .innerJoin(academicPrograms, eq(academicPrograms.id, documentPrograms.programId))
    .innerJoin(users, eq(users.id, documents.uploadedBy))
    .leftJoin(reviewers, eq(reviewers.id, documents.reviewedBy))
    .where(filters.length ? and(...filters) : undefined)
    .groupBy(documents.id, users.name, reviewers.name)
    .orderBy(desc(documents.createdAt))
    .limit(500);

  return NextResponse.json({ documents: rows });
}
