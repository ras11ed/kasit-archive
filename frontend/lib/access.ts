import { and, eq, exists, sql } from "drizzle-orm";

import type { CurrentUser } from "./auth";
import { db } from "./db";
import { documentPrograms, documents, userPrograms } from "./db/schema";

export const isAdmin = (user: CurrentUser) => user.globalRole === "system_admin";

/** Program IDs the user belongs to, or null for administrators (all programs). */
export async function memberProgramIds(user: CurrentUser): Promise<string[] | null> {
  if (isAdmin(user)) return null;

  const rows = await db
    .select({ programId: userPrograms.programId })
    .from(userPrograms)
    .where(eq(userPrograms.userId, user.id));

  return rows.map((row) => row.programId);
}

export function documentAccess(user: CurrentUser, id: string) {
  return and(eq(documents.id, id), isAdmin(user) ? undefined : exists(
    db.select({ id: userPrograms.id }).from(userPrograms)
      .innerJoin(documentPrograms, eq(documentPrograms.programId, userPrograms.programId))
      .where(and(eq(userPrograms.userId, user.id), eq(documentPrograms.documentId, id)))
  ));
}

// A shared document can be approved by a head of any linked program.
export function reviewAccess(user: CurrentUser) {
  if (isAdmin(user)) return sql<boolean>`true`;
  return sql<boolean>`exists (
    select 1 from document_programs dp
    join user_programs up on up.program_id = dp.program_id
    where dp.document_id = documents.id
      and up.user_id = ${user.id} and up.role = 'department_head'
  )`;
}

/** The document, if it exists and the user may see it. */
export async function findAccessibleDocument(user: CurrentUser, documentId: string) {
  if (!UUID.test(documentId)) return null;

  const [document] = await db
    .select()
    .from(documents)
    .where(documentAccess(user, documentId))
    .limit(1);

  return document ?? null;
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
