import { NextResponse, connection } from "next/server";
import { and, desc, eq, inArray, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import { requireUser } from "@/lib/auth";
import { memberProgramIds } from "@/lib/access";
import { db } from "@/lib/db";
import {
  academicPrograms,
  documentPrograms,
  documents,
  documentStatusEnum,
  users,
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

  const programIds = await memberProgramIds(user);
  if (programIds?.length === 0) return NextResponse.json({ documents: [] });

  const filters: SQL[] = [];
  if (programIds) filters.push(inArray(documentPrograms.programId, programIds));
  if (programId) filters.push(eq(documentPrograms.programId, programId));
  if (status && (documentStatusEnum.enumValues as readonly string[]).includes(status)) {
    filters.push(eq(documents.status, status as Status));
  }

  const rows = await db
    .select({
      id: documents.id,
      fileName: documents.fileName,
      fileType: documents.fileType,
      fileSize: documents.fileSize,
      status: documents.status,
      processingError: documents.processingError,
      createdAt: documents.createdAt,
      reviewedAt: documents.reviewedAt,
      programId: academicPrograms.id,
      programName: academicPrograms.name,
      uploadedBy: users.name,
      reviewedBy: reviewers.name,
    })
    .from(documents)
    .innerJoin(documentPrograms, eq(documentPrograms.documentId, documents.id))
    .innerJoin(academicPrograms, eq(academicPrograms.id, documentPrograms.programId))
    .innerJoin(users, eq(users.id, documents.uploadedBy))
    .leftJoin(reviewers, eq(reviewers.id, documents.reviewedBy))
    .where(filters.length ? and(...filters) : undefined)
    .orderBy(desc(documents.createdAt))
    .limit(500);

  return NextResponse.json({ documents: rows });
}
