import { NextResponse, connection } from "next/server";
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { scope, UUID } from "@/lib/access";
import { requireUser } from "@/lib/auth";

export async function GET(req: Request) {
  await connection();
  const { user, error } = await requireUser();
  if (error) return error;
  const q = new URL(req.url).searchParams;
  const minutes = q.get("minutes"),
    query = q.get("q")?.trim();
  if (minutes && UUID.test(minutes)) {
    const data = await db.execute<{
      content: string;
    }>(sql`select c.content from rag_chunks c
 where c.document_id=${minutes}::uuid and exists(select from ${scope(user)} a where a.document_id=c.document_id and a.published)
 order by c.chunk_index limit 300`);
    const lines = data.rows
      .flatMap((r) => r.content.split(/[\n؛]/))
      .map((s) => s.trim())
      .filter(
        (s) =>
          s.length >= 12 &&
          s.length <= 600 &&
          /قرر|تقرر|تكليف|يكلف|اعتماد|أوصت|اتفق|التنسيب|resolved|decided|assigned|approved/i.test(
            s,
          ),
      );
    return NextResponse.json({ lines: [...new Set(lines)].slice(0, 40) });
  }
  if (!query || query.length > 180)
    return NextResponse.json({ error: "Bad query" }, { status: 400 });
  const rows =
    await db.execute(sql`select distinct c.document_id as id from rag_chunks c
 where c.document_id in(select a.document_id from ${scope(user)} a where a.published)
 and strpos(lower(c.content),lower(${query}))>0`);
  return NextResponse.json({ ids: rows.rows.map((r) => r.id) });
}
