import { NextResponse, connection } from "next/server";
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { scope } from "@/lib/access";
import { z } from "zod";

export async function GET() {
  await connection();
  const { user, error } = await requireUser();
  if (error) return error;
  const list =
    await db.execute(sql`select id,question,feedback,case when ok then answer end as answer,case when ok then citations end as sources
 from assistant_turns t cross join lateral(select not exists(
 select from jsonb_array_elements(t.citations) c where not exists(select from ${scope(user)} a
 where a.published and a.document_id=(c->>'documentId')::uuid)) as ok) checked
 where user_id=${user.id} order by created_at desc limit 50`);
  return NextResponse.json(
    { list: list.rows },
    { headers: { "cache-control": "private, no-store" } },
  );
}
export async function POST(req: Request) {
  const { user, error } = await requireUser();
  if (error) return error;
  const input = z
    .object({ id: z.uuid(), action: z.enum(["delete", "up", "down"]) })
    .safeParse(await req.json().catch(() => null));
  if (!input.success)
    return NextResponse.json({ error: "Invalid choice" }, { status: 400 });
  const { id, action } = input.data;
  const change =
    action === "delete"
      ? sql`delete from assistant_turns`
      : sql`update assistant_turns set feedback=${action === "up" ? 1 : -1}`;
  await db.execute(sql`${change} where user_id=${user.id} and id=${id}`);
  return NextResponse.json({ ok: true });
}
