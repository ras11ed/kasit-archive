import { connection, NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { scope } from "@/lib/access";
import { workspace, programAccess } from "@/lib/workspace-db";
import { kinds, parents } from "@/lib/workspace";

export async function GET() {
  await connection();
  const { user, error } = await requireUser();
  if (error) return error;
  return NextResponse.json(await workspace(user), {
    headers: { "cache-control": "private, no-store" },
  });
}
const title = z.string().trim().min(1).max(300);
const data = z.object({
  title,
  description: z.string().trim().max(5000),
  due: z.iso.date().nullable(),
  assignee: z.uuid().nullable(),
  target: z.number().min(0).max(100).nullable(),
  actual: z.number().min(0).max(100).nullable(),
});
const ref = { id: z.uuid(), seq: z.number().int().positive() };
const operation = z.discriminatedUnion("action", [
  data.extend({
    action: z.literal("create"),
    program: z.uuid(),
    kind: z.enum(kinds),
    parent: z.uuid().nullable(),
    year: z
      .string()
      .regex(/^20\d{2}-20\d{2}$/)
      .refine((x) => +x.slice(5) === +x.slice(0, 4) + 1),
    term: z.enum(["1", "2", "3"]),
    checklist: z.array(title).max(50).default([]),
  }),
  data.extend({ action: z.literal("edit"), ...ref }),
  z.object({
    action: z.literal("state"),
    ...ref,
    state: z.enum(["open", "active", "done"]),
  }),
  z.object({ action: z.literal("retire"), ...ref }),
  z.object({ action: z.literal("link"), id: z.uuid(), documentId: z.uuid() }),
  z.object({ action: z.literal("unlink"), id: z.uuid(), documentId: z.uuid() }),
]);
export async function POST(request: Request) {
  const { user, error } = await requireUser();
  if (error) return error;
  const parsed = operation.safeParse(await request.json().catch(() => null));
  const fail = (msg: string, status = 400) =>
    NextResponse.json({ error: msg }, { status });
  if (!parsed.success)
    return fail("تحقّق من الحقول والسنة والموعد. Check the fields and dates.");
  const x = parsed.data,
    uid = user.id,
    access = programAccess(user);
  const blocked = () =>
    fail(
      "لا تملك الصلاحية أو تغيّر السجل. حدّث الصفحة. Access denied or item changed.",
      409,
    );
  try {
    if (x.action === "create") {
      if ((x.kind === "requirement" || x.kind === "outcome") && !x.parent)
        return fail("اختر معيارًا أو مساقًا.");
      if (x.checklist.length && !["course", "standard"].includes(x.kind))
        return blocked();
      const parentKinds = parents[x.kind];
      const result = await db.execute(sql`with added as (
 insert into workspace_items(program_id,kind,title,description,academic_year,term,parent_id,assignee,due_date,target,actual,created_by,updated_by)
 select a.id,${x.kind},${x.title},${x.description},${x.year},${x.term},${x.parent}::uuid,${x.assignee}::uuid,${x.due}::date,${x.target}::numeric,${x.actual}::numeric,${uid},${uid}
 from (${access}) a left join workspace_items p on p.id=${x.parent}::uuid and p.program_id=a.id and not p.retired
 where a.id=${x.program} and (a.manage or (${x.kind}::text not in ('standard','committee') and (p.id is null or p.created_by=${uid} or p.assignee=${uid})))
 and (${x.parent}::uuid is null or (p.kind in (select jsonb_array_elements_text(${JSON.stringify(parentKinds)}::jsonb)) and p.academic_year=${x.year} and p.term=${x.term}))
 and (${x.assignee}::uuid is null or ((a.manage or ${x.assignee}::uuid=${uid}) and exists(
 select from user_programs m join users u on u.id=m.user_id and u.is_active where m.program_id=a.id and m.user_id=${x.assignee}::uuid)))
 returning *
 ), checklist as (
 insert into workspace_items(program_id,kind,title,academic_year,term,parent_id,created_by,updated_by,assignee,due_date)
 select a.program_id,'requirement',n,a.academic_year,a.term,a.id,a.created_by,a.updated_by,a.assignee,a.due_date
 from added a cross join jsonb_array_elements_text(${JSON.stringify(x.checklist)}::jsonb) as t(n)
 ) select id from added`);
      return result.rows.length ? NextResponse.json(result.rows[0]) : blocked();
    }
    const permission = sql`(a.manage or i.created_by=${uid} or i.assignee=${uid})`;
    if (x.action === "link" || x.action === "unlink") {
      const condition = sql`i.id=${x.id}::uuid and not i.retired and ${permission} and i.program_id=a.id`;
      const result =
        x.action === "link"
          ? await db.execute(sql`
 insert into workspace_links(item_id,program_id,document_id,created_by)
 select i.id,i.program_id,v.document_id,${uid} from workspace_items i cross join (${access}) a
 join ${scope(user)} v on v.program_id=a.id and v.published and v.document_id=${x.documentId}::uuid
 where ${condition} returning item_id`)
          : await db.execute(sql`with removed as (
 delete from workspace_links l using workspace_items i,(${access}) a where ${condition}
 and l.item_id=i.id and l.document_id=${x.documentId}::uuid returning l.*)
 insert into workspace_events(program_id,actor,action,item_id,document_id)
 select program_id,${uid},'unlink',item_id,document_id from removed returning id`);
      return result.rows.length ? NextResponse.json({ ok: true }) : blocked();
    }
    const changes =
      x.action === "edit"
        ? sql`title=${x.title},description=${x.description},due_date=${x.due}::date,
 assignee=${x.assignee}::uuid,target=${x.target}::numeric,actual=${x.actual}::numeric`
        : x.action === "state"
          ? sql`state=${x.state}`
          : sql`retired=true`;
    const guard =
      x.action === "edit"
        ? sql`and (a.manage or i.created_by=${uid})
 and (${x.assignee}::uuid is not distinct from i.assignee or (a.manage and (${x.assignee}::uuid is null or exists(
 select from user_programs m join users u on u.id=m.user_id and u.is_active where m.user_id=${x.assignee}::uuid and m.program_id=i.program_id))))`
        : x.action === "retire"
          ? sql`and (a.manage or i.created_by=${uid}) and not exists(select from workspace_items child where child.parent_id=i.id and not child.retired)`
          : sql`and i.kind in ('task','decision','event')`;
    const result =
      await db.execute(sql`update workspace_items i set ${changes},seq=i.seq+1,updated_by=${uid},updated_at=now()
 from (${access}) a where i.id=${x.id} and i.program_id=a.id and i.seq=${x.seq} and not i.retired and ${permission} ${guard} returning i.id`);
    return result.rows.length ? NextResponse.json({ ok: true }) : blocked();
  } catch (e) {
    const err = e as { code?: string; cause?: { code?: string } };
    if ((err.cause?.code ?? err.code) === "23505")
      return fail("هذا العنوان أو الربط موجود مسبقًا. Already exists.", 409);
    throw e;
  }
}
