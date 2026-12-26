import "dotenv/config";
import { neon } from "@neondatabase/serverless";
import { embedText } from "./embeddings";
import { knownIndex } from "./embedding-store";

export interface SearchHit {
  chunkId: string;
  documentId: string;
  fileName: string;
  location: string;
  text: string;
  score: number;
}

export async function searchDocuments(
  question: string,
  documentIds: string[],
  topK = 5,
): Promise<SearchHit[]> {
  // القائمة الفارغة لا تسمح بالبحث في أي وثيقة.
  if (documentIds.length === 0) return [];

  if (!question.trim()) {
    throw new Error("السؤال فارغ.");
  }

  if (!Number.isInteger(topK) || topK < 1 || topK > 10) {
    throw new Error("عدد النتائج يجب أن يكون من 1 إلى 10.");
  }

  const databaseUrl = process.env.DATABASE_URL;

  if (!databaseUrl) {
    throw new Error("DATABASE_URL غير موجود.");
  }

  const sql = neon(databaseUrl);
  // Never silently skip older documents that still need BGE-M3 vectors.
  const [missing] = await sql`
    SELECT 1 FROM unnest(${documentIds}::uuid[]) AS allowed(id)
    LEFT JOIN rag_documents d ON d.id = allowed.id AND ${knownIndex(sql)}
    LEFT JOIN rag_chunks c ON c.document_id = d.id
    WHERE c.embedding_bge_m3 IS NULL LIMIT 1
  `;
  if (missing) {
    throw new Error(
      "فهرس البحث غير مكتمل للوثائق المحددة. Search index incomplete for the selected documents.",
    );
  }
  const vectorText = JSON.stringify(await embedText(question));

  const rows = await sql`
    WITH hits AS (
    SELECT
      c.id AS "chunkId",
      d.id AS "documentId",
      d.file_name AS "fileName",
      c.location,
      c.content AS text, c.chunk_index,
      1 - (c.embedding_bge_m3 <=> ${vectorText}::vector) AS score
    FROM rag_chunks c
    JOIN rag_documents d ON d.id = c.document_id
    WHERE ${knownIndex(sql)}
      AND d.id = ANY(${documentIds}::uuid[]) AND c.embedding_bge_m3 IS NOT NULL
    ORDER BY c.embedding_bge_m3 <=> ${vectorText}::vector
    LIMIT ${topK}
    )
    SELECT h.*, intro.content AS opening FROM hits h
    LEFT JOIN LATERAL (
      SELECT c.content FROM rag_chunks c
      WHERE c.document_id=h."documentId" AND c.location=h.location
        AND c.chunk_index<h.chunk_index AND h."fileName" ~* '[.](csv|xlsx)$'
      ORDER BY c.chunk_index LIMIT 1
    ) intro ON true
    ORDER BY h.score DESC, h."chunkId"
  `;

  return rows.map((row) => ({
    chunkId: String(row.chunkId),
    documentId: String(row.documentId),
    fileName: String(row.fileName),
    location: String(row.location ?? ""),
    text: withSheetContext(String(row.text), String(row.opening ?? "")),
    score: Number(row.score),
  }));
}

// Keep the first logical row with distant hits. It may be a title, so do not
// present it as an inferred schema or append unrelated rows from the sheet.
export function withSheetContext(text: string, opening: string) {
  if (!/^(CSV table|Worksheet): /.test(opening)) return text;
  const first = opening.split(/\n\n(?:CSV table|Worksheet): /, 1)[0];
  if (text.includes(first)) return text;
  return `بداية الورقة (للسياق فقط)\n${first}\n\nالمقطع المطابق\n${text}`;
}
