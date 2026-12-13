import { and, eq, inArray } from "drizzle-orm";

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

/** The document, if it exists and the user may see it. */
export async function findAccessibleDocument(user: CurrentUser, documentId: string) {
  if (!UUID.test(documentId)) return null;

  const [document] = await db
    .select()
    .from(documents)
    .where(eq(documents.id, documentId))
    .limit(1);

  if (!document) return null;

  const programIds = await memberProgramIds(user);

  if (programIds === null) return document;
  if (programIds.length === 0) return null;

  const [link] = await db
    .select({ id: documentPrograms.id })
    .from(documentPrograms)
    .where(
      and(
        eq(documentPrograms.documentId, documentId),
        inArray(documentPrograms.programId, programIds)
      )
    )
    .limit(1);

  return link ? document : null;
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
