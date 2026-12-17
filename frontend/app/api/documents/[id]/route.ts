import { NextResponse, connection } from 'next/server';
import { sql } from 'drizzle-orm';
import { requireUser } from '@/lib/auth';
import { workflowScope, UUID } from '@/lib/access';
import { db } from '@/lib/db';

export async function GET(_request: Request, ctx: RouteContext<'/api/documents/[id]'>) {
  await connection();
  const { user, error } = await requireUser();
  if (error) return error;
  const { id } = await ctx.params;
  const missing = () => NextResponse.json({error: 'Document not found.'}, {status: 404});
  if (!UUID.test(id)) return missing();
  const { rows } = await db.execute(sql`
    select d.id,d.revision,d.file_name as "fileName",d.file_type as "fileType",d.file_size::float8 as "fileSize",
      (d.status='indexing' and d.reviewed_at is not null and d.reviewed_at < now()-interval '15 minutes') as "indexDelayed", d.uploaded_by=${user.id}::uuid as "isMine",d.status,d.processing_error as "processingError",d.created_at as "createdAt",d.reviewed_at as "reviewedAt",
      u.name as "uploadedBy",r.name as "reviewedBy",bool_or(a.can_review) as "canReview",
      bool_or(a.can_revise) as "canRevise", bool_or(a.published) as published,
      json_agg(json_build_object('id',p.id,'name',p.name,'manage',a.can_manage,'step',a.event_step)
        order by p.name) as programs
    from ${workflowScope(user)} a join documents d on d.id=a.document_id
    join users u on u.id=d.uploaded_by left join users r on r.id=d.reviewed_by
    join academic_programs p on p.id=a.program_id
    where not a.withdrawn and d.archive_id=(select archive_id from documents where id=${id}::uuid)
    group by d.id,u.name,r.name order by d.revision desc
  `);
  const doc = rows.find(row => row.id === id);
  if (!doc) return missing();
  const versions = rows.map(({id,revision,fileName,status,createdAt,uploadedBy,reviewedBy,reviewedAt,published}) =>
    ({id,revision,fileName,status,createdAt,uploadedBy,reviewedBy,reviewedAt,published}));
  return NextResponse.json({document:{...doc,versions}});
}
