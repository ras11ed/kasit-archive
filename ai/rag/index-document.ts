import "dotenv/config";
import { neon } from "@neondatabase/serverless";

import type {
  IndexDocumentInput,
  IndexDocumentResult,
} from "./types";

import { prepareChunks } from "./chunk-document";
import { embedText, EMBEDDING_MODEL } from "./embeddings";

export async function indexDocument(
  input: IndexDocumentInput
): Promise<IndexDocumentResult> {
  const databaseUrl = process.env.DATABASE_URL;

  if (!databaseUrl) {
    throw new Error("DATABASE_URL غير موجود.");
  }

  if (!input.fileName.trim()) {
    throw new Error("اسم الملف مطلوب.");
  }

  const chunks = prepareChunks(input);

  // حد أولي لمنع معالجة ملف ضخم بالخطأ.
  if (chunks.length > 300) {
    throw new Error("الوثيقة تجاوزت 300 مقطع؛ قسّميها لأجزاء أصغر.");
  }

  const prepared = [];

  // نكمل توليد جميع المتجهات قبل الكتابة في قاعدة البيانات.
  for (const chunk of chunks) {
    const vector = await embedText(chunk.text, "document");

    prepared.push({
      ...chunk,
      vector: JSON.stringify(vector),
    });
  }

  const sql = neon(databaseUrl);

  await sql.transaction([
    sql`
      INSERT INTO rag_documents (
        id,
        file_name,
        embedding_model,
        status
      )
      VALUES (
        ${input.documentId}::uuid,
        ${input.fileName},
        ${EMBEDDING_MODEL},
        'indexed'
      )
    `,

    ...prepared.map(
      (chunk) => sql`
        INSERT INTO rag_chunks (
          document_id,
          chunk_index,
          content,
          location,
          embedding
        )
        VALUES (
          ${input.documentId}::uuid,
          ${chunk.chunkIndex},
          ${chunk.text},
          ${chunk.location},
          ${chunk.vector}::vector
        )
      `
    ),
  ]);

  return {
    documentId: input.documentId,
    status: "indexed",
    chunksCount: prepared.length,
  };
}