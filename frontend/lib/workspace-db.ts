import { sql } from "drizzle-orm";
import type { CurrentUser } from "./auth";
import { scope } from "./access";
import { db } from "./db";
import type { Workspace } from "./workspace";

export function programAccess(user: CurrentUser) {
  return sql`select p.id,p.name,d.code as department, (u.global_role='system_admin' or coalesce(up.role='department_head',false)) as manage
 from academic_programs p join departments d on d.id=p.department_id join users u on u.id=${user.id} and u.is_active
 left join user_programs up on up.program_id=p.id and up.user_id=u.id
 where p.is_active and d.is_active and (u.global_role='system_admin' or up.id is not null)`;
}

export async function workspace(user: CurrentUser) {
  const result = await db.execute<{ data: Workspace }>(sql`
with allowed as (${programAccess(user)}), visible as (
 select a.document_id,a.program_id from ${scope(user)} a join allowed p on p.id=a.program_id where a.published
), items as (
 select i.id,i.title,i.kind,i.description,i.program_id as program,i.parent_id as parent,i.academic_year as year,
 i.term,i.due_date as due,i.assignee,i.created_by as creator,i.state,i.seq,i.target,i.actual,
 coalesce((select json_agg(l.document_id order by l.created_at) from workspace_links l
 join visible v using(document_id,program_id) where l.item_id=i.id),'[]') as links
 from workspace_items i join allowed a on a.id=i.program_id where not i.retired order by i.created_at desc
), people as (
 select u.id,u.name,up.program_id as program from user_programs up join allowed p on p.id=up.program_id
 join users u on u.id=up.user_id and u.is_active and u.auth0_id not like 'pending:%' order by u.name
), files as (
 select d.id,d.file_name as name,d.revision,d.file_size as size,d.created_at as date,d.metadata,v.program_id as program
 from visible v join documents d on d.id=v.document_id order by d.created_at desc
), activity as (
 select e.program_id as program,e.action,u.name as actor,e.occurred_at as at,coalesce(i.title,d.file_name) as title
 from workspace_events e join allowed p on p.id=e.program_id join users u on u.id=e.actor
 left join workspace_items i on i.id=e.item_id left join documents d on d.id=e.document_id
 where e.document_id is null or exists(select from ${scope(user)} a where a.document_id=e.document_id and a.program_id=e.program_id and not a.withdrawn)
 order by e.occurred_at desc limit 150
)
select json_build_object('programs',(select json_agg(allowed order by department,name) from allowed),
'people',(select json_agg(people) from people),'items',(select json_agg(items) from items),
'files',(select json_agg(files) from files),'activity',(select json_agg(activity) from activity)) as data`);
  const d = result.rows[0].data;
  return {
    programs: d.programs ?? [],
    people: d.people ?? [],
    items: d.items ?? [],
    files: d.files ?? [],
    activity: d.activity ?? [],
  };
}
