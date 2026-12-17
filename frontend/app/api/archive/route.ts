import { aiService } from '@/lib/ai-service';
import { NextResponse, connection } from 'next/server';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { scope } from '@/lib/access';
import { db } from '@/lib/db';

export async function GET() {
  await connection();
  const { user, error } = await requireUser();
  if (error) return error;
  const {rows} = await db.execute(sql`
    select e.id,e.document_id as "documentId",p.id as "programId",p.name as program,
      d.file_name as "fileName",e.reason,e.step,e.occurred_at as "withdrawnAt",u.name as actor,
      d.archive_id as "archiveId",
      e.withdrawn, (a.withdrawn and a.event_id=e.id) as active
    from ${scope(user)} a join archive_events e on e.document_id=a.document_id and e.program_id=a.program_id
    join documents d on d.id=e.document_id join academic_programs p on p.id=e.program_id
    join users u on u.id=e.actor_id
    where a.can_manage order by "withdrawnAt" desc
  `);
  return NextResponse.json({items:rows.filter(r=>r.active), history:rows});
}

const target = z.object({
  documentId:z.uuid(),
  programs:z.array(z.object({id:z.uuid(),step:z.number().int().nonnegative()})).min(1).max(500),
});
const action = z.discriminatedUnion('action', [
  target.extend({action:z.literal('withdraw'),reason:z.string().trim().min(1).max(500)}),
  target.extend({action:z.literal('restore')}),
]);

export async function POST(request: Request) {
  const {user,error} = await requireUser();
  if (error) return error;
  const parsed = action.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({error:'حدد البرامج وسبب السحب.'},{status:400});
  const input = parsed.data;
  const withdraw = input.action === 'withdraw';
  // Write the entire selection or nothing, including on conflicting concurrent requests.
  try {
    const result = await db.execute(sql`
      with wanted as (
        select distinct * from jsonb_to_recordset(${JSON.stringify(input.programs)}::jsonb) x(id uuid,step integer)
      ), eligible as (
        select d.archive_id,d.id,a.program_id,a.event_step
        from ${scope(user)} a join wanted w on w.id=a.program_id and w.step=a.event_step
        join documents d on d.id=a.document_id
        where d.id=${input.documentId}::uuid and a.can_manage and a.withdrawn=${!withdraw}
      )
      insert into archive_events(archive_id,document_id,program_id,actor_id,withdrawn,reason,step)
      select archive_id,id,program_id,${user.id}::uuid,${withdraw},${withdraw ? input.reason : null},event_step+1
      from eligible where (select count(*) from eligible)=${input.programs.length}
      returning id
    `);
    if (result.rows.length) return NextResponse.json({ok:true});
  } catch (e) {
    const err = e as {code?:string;cause?:{code?:string}};
    if ((err.cause?.code ?? err.code) !== '23505') throw e;
  }
  return NextResponse.json({error:'الصلاحية غير متاحة أو تغيّرت حالة المستند. حدّث الصفحة.'},{status:409});
}

export async function DELETE(request: Request) {
  const {user,error} = await requireUser({admin:true});
  if (error) return error;
  const input = z.object({documentId:z.uuid(),eventId:z.uuid(),confirmation:z.string().min(1)})
    .strict().safeParse(await request.json().catch(()=>null));
  if (!input.success) return NextResponse.json({error:'Invalid confirmation'},{status:400});
  const {documentId,eventId,confirmation} = input.data;
  const {rows} = await db.execute(sql`select purge_archive(${user.id}::uuid,${documentId}::uuid,${eventId}::uuid,${confirmation}) as count`);
  if (!rows[0]?.count) return NextResponse.json({error:'تحقق من الاسم، واسحب الملف من كل البرامج وانتظر انتهاء المعالجة. Check the name, withdraw from every program and wait for processing to finish.'},{status:409});
  // A committed cleanup job survives timeouts and worker restarts.
  const cleanup = await aiService<{pending:boolean}>('/archive/cleanup',{method:'POST'}).catch(()=>null);
  return NextResponse.json({pending:cleanup?.pending ?? true});
}
