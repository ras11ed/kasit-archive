import { connection, NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser, type CurrentUser } from "@/lib/auth";
import { scope } from "@/lib/access";

function allowed(user: CurrentUser) {
  return sql`select p.id,p.name,d.code department,
 (u.global_role='system_admin' or coalesce(up.role='department_head',false)) manage
 from academic_programs p join departments d on d.id=p.department_id join users u on u.id=${user.id} and u.is_active
 left join user_programs up on up.program_id=p.id and up.user_id=u.id
 where p.is_active and d.is_active and (u.global_role='system_admin' or up.id is not null)`;
}

export async function GET() {
  await connection();
  const { user, error } = await requireUser();
  if (error) return error;
  const { rows } =
    await db.execute(sql`with programs as (${allowed(user)}), files as (
 select a.program_id program,d.id,d.file_name name,d.revision,d.reviewed_at approved
 from ${scope(user)} a join programs p on p.id=a.program_id join documents d on d.id=a.document_id where a.published
 ), people as (
 select u.id,u.name,p.id program from programs p join user_programs up on up.program_id=p.id
 join users u on u.id=up.user_id and u.is_active and u.auth0_id not like 'pending:%' where p.manage
 ), items as (
 select i.id,i.program_id program,s.title standard,i.title,i.description notes,i.assignee,u.name owner,
 i.academic_year as year,i.term,i.due_date due,i.seq,i.updated_at updated,
 coalesce((select json_agg(f order by f.name,f.id) from workspace_links l join files f on f.id=l.document_id and f.program=l.program_id where l.item_id=i.id),'[]') sources
 from programs p join workspace_items i on i.program_id=p.id and i.kind='requirement' and not i.retired
 join workspace_items s on s.id=i.parent_id and s.kind='standard' and not s.retired
 left join users u on u.id=i.assignee and u.is_active and exists(select from user_programs m where m.user_id=u.id and m.program_id=i.program_id)
 )
 select coalesce((select json_agg(p order by department,name,p.id) from programs p),'[]') programs,
 coalesce((select json_agg(i order by standard,title,i.id) from items i),'[]') items,
 coalesce((select json_agg(f order by f.name) from files f join programs p on p.id=f.program where p.manage),'[]') files,
 coalesce((select json_agg(m order by name) from people m),'[]') people,
 (now() at time zone 'Asia/Amman')::date::text today`);
  return NextResponse.json(rows[0], {
    headers: { "Cache-Control": "private, no-store" },
  });
}
const title = z.string().trim().min(1).max(300);
const fields = {
  title,
  notes: z.string().trim().max(2000),
  due: z.iso.date().nullable(),
  assignee: z.uuid().nullable(),
};
const ref = { id: z.uuid(), seq: z.number().int().positive() };
const schema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("create"),
    program: z.uuid(),
    standard: title,
    year: z
      .string()
      .regex(/^20\d\d-20\d\d$/)
      .refine((v) => Number(v.slice(0, 4)) + 1 === Number(v.slice(5))),
    term: z.enum(["1", "2", "3"]),
    ...fields,
  }),
  z.object({ action: z.literal("edit"), ...ref, ...fields }),
  z.object({ action: z.literal("retire"), ...ref }),
  z.object({
    action: z.enum(["link", "unlink"]),
    ...ref,
    documentId: z.uuid(),
  }),
]);
export async function POST(req: Request) {
  const { user, error } = await requireUser();
  if (error) return error;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success)
    return NextResponse.json(
      { error: "تحقق من الحقول والتواريخ. Check fields and dates." },
      { status: 400 },
    );
  const x = parsed.data,
    uid = user.id;
  const managers = sql`select id from (${allowed(user)}) a where manage`;
  const conflict = () =>
    NextResponse.json(
      {
        error:
          "تحقّق من الصلاحية وتكرار البند وحدّث الصفحة. Check permissions, duplicates and refresh.",
      },
      { status: 409 },
    );
  const owner = "assignee" in x ? x.assignee : null;
  const ownerValid = sql`(${owner}::uuid is null or exists(select from user_programs up join users u on u.id=up.user_id
 where up.program_id=m.id and up.user_id=${owner}::uuid and u.is_active and u.auth0_id not like 'pending:%'))`;
  try {
    if (x.action === "create") {
      const result = await db.execute(sql`with eligible as (
 select m.id from (${managers}) m where m.id=${x.program} and ${ownerValid}
 ), added as (
 insert into workspace_items(program_id,kind,title,academic_year,term,created_by,updated_by)
 select id,'standard',${x.standard},${x.year},${x.term},${uid},${uid} from eligible
 on conflict do nothing returning id,program_id
 ), parent as (
 select * from added union all select s.id,s.program_id from workspace_items s join eligible e on e.id=s.program_id
 where s.kind='standard' and not s.retired and s.parent_id is null and lower(trim(s.title))=lower(${x.standard}) and s.academic_year=${x.year} and s.term=${x.term}
 )
 insert into workspace_items(program_id,parent_id,kind,title,description,academic_year,term,assignee,due_date,created_by,updated_by)
 select program_id,id,'requirement',${x.title},${x.notes},${x.year},${x.term},${owner}::uuid,${x.due}::date,${uid},${uid} from parent returning id`);
      return result.rows.length
        ? NextResponse.json(result.rows[0])
        : conflict();
    }
    const change =
      x.action === "edit"
        ? sql`title=${x.title},description=${x.notes},due_date=${x.due}::date,assignee=${owner}::uuid,`
        : x.action === "retire"
          ? sql`retired=true,`
          : sql.empty();
    const file = "documentId" in x ? x.documentId : null;
    const link = x.action === "link",
      unlink = x.action === "unlink";
    const guard = link
      ? sql`and exists(select from ${scope(user)} a where a.published and a.program_id=i.program_id and a.document_id=${file})`
      : unlink
        ? sql`and exists(select from workspace_links l where l.item_id=i.id and l.document_id=${file})`
        : sql.empty();
    const write = link
      ? sql`insert into workspace_links(item_id,program_id,document_id,created_by) select id,program_id,${file},${uid} from changed returning item_id`
      : unlink
        ? sql`delete from workspace_links where item_id in(select id from changed) and document_id=${file} returning item_id`
        : sql`select id from changed`;
    const result = await db.execute(sql`with changed as (
 update workspace_items i set ${change} updated_by=${uid},updated_at=now(),seq=i.seq+1 from (${managers}) m
 where m.id=i.program_id and i.id=${x.id} and i.seq=${x.seq} and not i.retired and i.kind='requirement'
 and exists(select from workspace_items s where s.id=i.parent_id and s.kind='standard' and not s.retired)
 and ${ownerValid} ${guard} returning i.id,i.program_id
 ) ${write}`);
    return result.rows.length ? NextResponse.json({ ok: true }) : conflict();
  } catch (err) {
    const e = err as { code?: string; cause?: { code?: string } };
    if ((e.cause?.code ?? e.code) === "23505") return conflict();
    throw err;
  }
}
