import "dotenv/config";
import { neon } from "@neondatabase/serverless";

import type { IndexDocumentInput, IndexDocumentResult } from "./types";

import { prepareSemanticChunks } from "./chunk-document";
import { embeddingProvider, embedTexts, modelFor } from "./embeddings";
import { vectorColumn } from "./embedding-store";

export async function indexDocument(input: IndexDocumentInput): Promise<IndexDocumentResult> {
  const databaseUrl = process.env.DATABASE_URL;

  if (!databaseUrl) {
    throw new Error("DATABASE_URL غير موجود.");
  }

  if (!input.fileName.trim()) {
    throw new Error("اسم الملف مطلوب.");
  }

  // Finish all batches before opening the transaction. A failed batch leaves no partial index.
  const provider = embeddingProvider();
  const sql = neon(databaseUrl);
  const column = vectorColumn(sql, provider);
  if (provider === "mistral") {
    // Catch an unapplied schema migration before sending text to a paid provider.
    await sql`SELECT embedding_mistral FROM rag_chunks LIMIT 0`;
  }
  const chunks = await prepareSemanticChunks(input, (probes) =>
    embedTexts(probes, "document", provider),
  );

  if (chunks.length > 300) {
    throw new Error("Document exceeds the 300-chunk limit.");
  }

  const vectors = await embedTexts(
    chunks.map((chunk) => chunk.text),
    "document",
    provider,
  );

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
        ${modelFor(provider)},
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
          ${column}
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
