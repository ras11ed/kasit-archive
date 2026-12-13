import "dotenv/config";
import { neon } from "@neondatabase/serverless";
import { embedText, EMBEDDING_MODEL } from "./embeddings";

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
  topK = 5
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

  // نستخدم query للأسئلة، وpassage للوثائق.
  const vector = await embedText(question, "query");
  const vectorText = JSON.stringify(vector);

  const allowedIds = JSON.stringify(
    documentIds.map(id => id.toLowerCase())
  );

  const sql = neon(databaseUrl);

  const rows = await sql`
    SELECT
      c.id AS "chunkId",
      d.id AS "documentId",
      d.file_name AS "fileName",
      c.location,
      c.content AS text,
      1 - (c.embedding <=> ${vectorText}::vector) AS score
    FROM rag_chunks c
    JOIN rag_documents d ON d.id = c.document_id
    WHERE d.status = 'indexed'
      AND d.embedding_model = ${EMBEDDING_MODEL}
      AND d.id::text IN (
        SELECT jsonb_array_elements_text(${allowedIds}::jsonb)
      )
    ORDER BY c.embedding <=> ${vectorText}::vector
    LIMIT ${topK}
  `;

  return rows.map(row => ({
    chunkId: String(row.chunkId),
    documentId: String(row.documentId),
    fileName: String(row.fileName),
    location: String(row.location ?? ""),
    text: String(row.text),
    score: Number(row.score),
  }));
}