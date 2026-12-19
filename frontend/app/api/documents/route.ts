import { NextResponse, connection } from 'next/server';
import { sql } from 'drizzle-orm';
import { requireUser } from '@/lib/auth';
import { scope, workflowScope, UUID } from '@/lib/access';
import { db } from '@/lib/db';

export async function GET(request: Request) {
  await connection();
  const { user, error } = await requireUser();
  if (error) return error;
  const params = new URL(request.url).searchParams;
  const status = params.get('status');
  const programId = params.get('programId');
  const view = params.get('view');
  if (programId && !UUID.test(programId)) return NextResponse.json({ error: 'Invalid program ID.' }, { status: 400 });

  // The chat selector only needs visible indexed titles, never review or uploader data.
  if (view === 'picker' && status === 'indexed') {
    const rows = await db.execute(sql`
      select d.id,d.file_name as "fileName",d.status
      from documents d
      where d.status='indexed' and exists (
        select 1 from ${scope(user)} a
        where a.document_id=d.id and a.published and not a.withdrawn
        ${programId ? sql`and a.program_id=${programId}::uuid` : sql.empty()}
      )
      order by d.created_at desc,d.id
    `);
    return NextResponse.json({ documents: rows.rows });
  }

  const rows = await db.execute(sql`
    select d.id,d.metadata, d.file_name as "fileName", d.file_type as "fileType", d.file_size::float8 as "fileSize",
      (d.status='indexing' and d.reviewed_at is not null and d.reviewed_at < now()-interval '15 minutes') as "indexDelayed", d.uploaded_by=${user.id}::uuid as "isMine",d.status, d.processing_error as "processingError", d.created_at as "createdAt", d.reviewed_at as "reviewedAt",
      d.revision, bool_or(a.can_review) as "canReview", bool_or(a.published) as published,
      json_agg(p.id) as "programIds", case when count(*)=1 then (array_agg(p.id))[1] end as "programId",
      string_agg(p.name, ' · ' order by p.name) as "programName", u.name as "uploadedBy", r.name as "reviewedBy"
    from ${workflowScope(user)} a join documents d on d.id=a.document_id
    join academic_programs p on p.id=a.program_id join users u on u.id=d.uploaded_by
    left join users r on r.id=d.reviewed_by
    where not a.withdrawn and (a.published or d.status <> 'indexed')
      ${view === 'review' ? sql`and a.can_review and d.status='pending_review'` : sql.empty()}
      ${view === 'picker' ? sql`and a.published` : sql.empty()}
      ${programId ? sql`and a.program_id=${programId}::uuid` : sql.empty()}
      ${status ? sql`and d.status::text=${status}` : sql.empty()}
    group by d.id,u.name,r.name order by ${view==='review'?sql`"isMine" desc,`:sql.empty()} d.created_at desc,d.id
  `);
  return NextResponse.json({documents: rows.rows});
}
