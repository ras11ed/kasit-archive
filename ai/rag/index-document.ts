import "dotenv/config";
import { neon } from "@neondatabase/serverless";

import type { IndexDocumentInput, IndexDocumentResult } from "./types";

import { prepareSemanticChunks } from "./chunk-document";
import { EMBEDDING_MODEL, embedTexts } from "./embeddings";

export async function indexDocument(input: IndexDocumentInput): Promise<IndexDocumentResult> {
  const databaseUrl = process.env.DATABASE_URL;

  if (!databaseUrl) {
    throw new Error("DATABASE_URL غير موجود.");
  }

  if (!input.fileName.trim()) {
    throw new Error("اسم الملف مطلوب.");
  }

  const sql = neon(databaseUrl);
  // Fail before loading the model if the schema has not yet been upgraded.
  await sql`SELECT embedding_bge_m3 FROM rag_chunks LIMIT 0`;
  const chunks = await prepareSemanticChunks(input, embedTexts);

  // حد أولي لمنع معالجة ملف ضخم بالخطأ.
  if (chunks.length > 300) {
    throw new Error("الوثيقة تجاوزت 300 مقطع؛ قسّميها لأجزاء أصغر.");
  }

  const vectors = await embedTexts(chunks.map((chunk) => chunk.text));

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

    ...chunks.map(
      (chunk, i) => sql`
        INSERT INTO rag_chunks (
          document_id,
          chunk_index,
          content,
          location,
          embedding_bge_m3
        )
        VALUES (
          ${input.documentId}::uuid,
          ${chunk.chunkIndex},
          ${chunk.text},
          ${chunk.location},
          ${JSON.stringify(vectors[i])}::vector
        )
      `,
    ),
  ]);

  return {
    documentId: input.documentId,
    status: "indexed",
    chunksCount: chunks.length,
  };
}
