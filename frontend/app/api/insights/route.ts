import { NextResponse, connection } from "next/server";
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { scope } from "@/lib/access";
import { requireUser } from "@/lib/auth";

export async function GET(req: Request) {
  await connection();
  const { user, error } = await requireUser();
  if (error) return error;
  const q = new URL(req.url).searchParams;
  const query=q.get("q")?.trim();
  if (!query || query.length > 180)
    return NextResponse.json({ error: "Bad query" }, { status: 400 });
  const rows =
    await db.execute(sql`select distinct c.document_id as id from rag_chunks c
 where c.document_id in(select a.document_id from ${scope(user)} a where a.published)
 and strpos(lower(c.content),lower(${query}))>0`);
  return NextResponse.json({ ids: rows.rows.map((r) => r.id) });
}
