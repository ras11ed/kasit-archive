import "dotenv/config";
import { neon } from "@neondatabase/serverless";
import { embedText, embeddingProvider } from "./embeddings";
import { knownIndex, vectorColumn } from "./embedding-store";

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
  const provider = embeddingProvider();
  const column = vectorColumn(sql, provider);
  // Fail before a paid query if a provider switch would silently omit part
  // of the permitted archive, including a previously withdrawn document.
  const [missing] = await sql`
    SELECT 1 FROM unnest(${documentIds}::uuid[]) AS allowed(id)
    LEFT JOIN rag_documents d ON d.id = allowed.id AND ${knownIndex(sql)}
    LEFT JOIN rag_chunks c ON c.document_id = d.id
    WHERE c.${column} IS NULL LIMIT 1
  `;
  if (missing) {
    throw new Error(
      "فهرس البحث غير مكتمل للوثائق المحددة. Search index incomplete for the selected documents.",
    );
  }
  const vectorText = JSON.stringify(await embedText(question, "query", provider));

  const rows = await sql`
    SELECT
      c.id AS "chunkId",
      d.id AS "documentId",
      d.file_name AS "fileName",
      c.location,
      c.content AS text,
      1 - (c.${column} <=> ${vectorText}::vector) AS score
    FROM rag_chunks c
    JOIN rag_documents d ON d.id = c.document_id
    WHERE ${knownIndex(sql)}
      AND d.id = ANY(${documentIds}::uuid[]) AND c.${column} IS NOT NULL
    ORDER BY c.${column} <=> ${vectorText}::vector
    LIMIT ${topK}
  `;

  return rows.map((row) => ({
    chunkId: String(row.chunkId),
    documentId: String(row.documentId),
    fileName: String(row.fileName),
    location: String(row.location ?? ""),
    text: String(row.text),
    score: Number(row.score),
  }));
}
