import type { NeonQueryFunction } from "@neondatabase/serverless";
import { embedTexts, modelFor, type EmbeddingProvider } from "./embeddings";

type Sql = NeonQueryFunction<false, false>;

// These SQL fragments are fixed identifiers. Never interpolate a provider string as SQL.
export function vectorColumn(sql: Sql, provider: EmbeddingProvider) {
  return provider === "mistral" ? sql`embedding_mistral` : sql`embedding`;
}

// embedding_model records which model created the original index. A backfill
// can add the other vector without changing that history or the document status.
export function knownIndex(sql: Sql) {
  return sql`d.status = 'indexed' AND d.embedding_model IN (${modelFor("e5")}, ${modelFor("mistral")})`;
}

type Scope = { viewer: string } | { indexingJob: true };

export async function fillDocumentVectors(
  sql: Sql,
  documentId: string,
  provider: EmbeddingProvider,
  scope: Scope,
) {
  const column = vectorColumn(sql, provider);
  // A worker retry has already reached indexAccepted. It is not published
  // during indexing. The separate CLI may only read currently published text.
  const allowed =
    "viewer" in scope
      ? sql`EXISTS (SELECT 1 FROM archive_scope(${scope.viewer}::uuid)
                   WHERE published AND document_id = d.id)`
      : sql`EXISTS (SELECT 1 FROM documents WHERE id = d.id AND status = 'indexing')`;
  const eligible = sql`d.id = ${documentId}::uuid AND ${knownIndex(sql)} AND ${allowed}`;
  const rows = await sql`
    SELECT c.id, c.content, c.${column} IS NULL AS missing
    FROM rag_chunks c JOIN rag_documents d ON d.id = c.document_id
    WHERE ${eligible} ORDER BY c.chunk_index
  `;
  if (!rows.length) throw new Error("No eligible indexed chunks for this document.");
  const pending = rows.filter((row) => row.missing);
  if (!pending.length) return 0;
  const vectors = await embedTexts(
    pending.map((row) => row.content),
    "document",
    provider,
  );
  const updates = pending.map((row, i) => ({
    id: row.id,
    content: row.content,
    value: JSON.stringify(vectors[i]),
  }));

  // No network call under a database lock. Recheck scope and the exact text
  // before writing the whole document in one statement. Never recreate deleted rows.
  const written = await sql`
    WITH matched AS MATERIALIZED (
      SELECT c.id, v.value
      FROM rag_chunks c JOIN rag_documents d ON d.id = c.document_id
      JOIN jsonb_to_recordset(${JSON.stringify(updates)}::jsonb)
        AS v(id uuid, content text, value text) ON c.id = v.id AND c.content = v.content
      WHERE ${eligible} AND c.${column} IS NULL
      FOR UPDATE OF c
    )
    UPDATE rag_chunks c SET ${column} = m.value::vector FROM matched m
    WHERE c.id = m.id AND (SELECT count(*) FROM matched) = ${pending.length}
    RETURNING c.id
  `;
  if (written.length !== pending.length) {
    throw new Error("Index or access changed during embedding. Check coverage before retrying.");
  }
  return written.length;
}
