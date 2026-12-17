import { and, eq, sql } from "drizzle-orm";
import type { CurrentUser } from "./auth";
import { db } from "./db";
import { documents } from "./db/schema";

export const isAdmin = (user: CurrentUser) => user.globalRole === "system_admin";
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const scope = (user: CurrentUser) => sql`archive_scope(${user.id}::uuid)`;

export function documentAccess(user: CurrentUser, id: string) {
  return and(eq(documents.id, id), sql`exists (
    select 1 from ${scope(user)} a where a.document_id=documents.id and not a.withdrawn
  )`);
}

// archive_scope checks ownership and membership across the entire file.
// A disabled destination also blocks new edits, without hiding historical records.
export function workflowScope(user: CurrentUser) {
  return sql`(
    select a.document_id,a.program_id,a.can_manage,
      a.can_review and inactive.document_id is null as can_review,
      a.can_revise and inactive.document_id is null as can_revise,
      a.published,a.withdrawn,a.event_step,a.event_id
    from ${scope(user)} a
    left join (
      select distinct dp.document_id from document_programs dp
      join academic_programs p on p.id=dp.program_id
      join departments dep on dep.id=p.department_id
      where not p.is_active or not dep.is_active
    ) inactive on inactive.document_id=a.document_id
  )`;
}

export function reviewAccess(user: CurrentUser) {
  return sql<boolean>`exists (
    select 1 from ${workflowScope(user)} a where a.document_id=documents.id and not a.withdrawn and a.can_review
  )`;
}

export async function findAccessibleDocument(user: CurrentUser, documentId: string) {
  if (!UUID.test(documentId)) return null;
  const [document] = await db.select().from(documents).where(documentAccess(user, documentId)).limit(1);
  return document ?? null;
}

export async function publishedIds(user: CurrentUser, id: string | null) {
  if (id && !UUID.test(id)) return [];
  const rows = await db.execute<{id: string}>(sql`select distinct document_id as id
    from ${scope(user)} where published ${id ? sql`and document_id=${id}::uuid` : sql.empty()}`);
  return rows.rows.map(r => r.id);
}
