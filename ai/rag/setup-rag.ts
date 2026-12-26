import "dotenv/config";
import { pathToFileURL } from "node:url";
import { neon, type NeonQueryFunction } from "@neondatabase/serverless";

// Keep the old column, table, chunk IDs and cascading FKs. The two models
// produce vectors in different spaces and cannot share a distance comparison.
export async function setupRag(sql: NeonQueryFunction<false, false>) {
  await sql.transaction([
    sql`
      CREATE TABLE IF NOT EXISTS rag_documents (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        file_name TEXT NOT NULL,
        embedding_model TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'uploaded'
          CHECK (status IN ('uploaded', 'parsing', 'embedding', 'indexed', 'failed')),
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `,
    sql`
      CREATE TABLE IF NOT EXISTS rag_chunks (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        document_id UUID NOT NULL REFERENCES rag_documents(id) ON DELETE CASCADE,
        chunk_index INTEGER NOT NULL,
        content TEXT NOT NULL,
        location TEXT,
        embedding VECTOR(384),
        UNIQUE (document_id, chunk_index)
      )
    `,
    sql`ALTER TABLE rag_chunks ADD COLUMN IF NOT EXISTS embedding_mistral VECTOR(1024)`,
    sql`
      DO $migration$
      BEGIN
        IF (SELECT count(*) FROM pg_attribute
            WHERE attrelid = 'rag_chunks'::regclass AND NOT attisdropped
              AND (attname, format_type(atttypid, atttypmod)) IN
                  (('embedding', 'vector(384)'), ('embedding_mistral', 'vector(1024)'))) <> 2 THEN
          RAISE EXCEPTION 'Incompatible embedding columns. Expected E5 vector(384) and Mistral vector(1024).';
        END IF;
        IF NOT EXISTS (
          SELECT FROM pg_constraint WHERE conrelid = 'rag_chunks'::regclass
            AND conname = 'rag_chunks_has_embedding'
        ) THEN
          ALTER TABLE rag_chunks ADD CONSTRAINT rag_chunks_has_embedding
            CHECK (embedding IS NOT NULL OR embedding_mistral IS NOT NULL);
        END IF;
      END
      $migration$
    `,
    // Only release the superseded write constraint after validating the restored
    // provider check. Keep all stored vectors and chunk IDs intact.
    sql`ALTER TABLE rag_chunks DROP CONSTRAINT IF EXISTS rag_chunks_requires_bge_m3`,
    sql`ALTER TABLE rag_chunks ALTER COLUMN embedding DROP NOT NULL`,
    sql`CREATE INDEX IF NOT EXISTS rag_chunks_document_idx ON rag_chunks (document_id)`,
    sql`
      CREATE TABLE IF NOT EXISTS analytics_records (
        document_id UUID NOT NULL REFERENCES rag_documents(id) ON DELETE CASCADE,
        record_id TEXT NOT NULL,
        record JSONB NOT NULL,
        PRIMARY KEY (document_id, record_id)
      )
    `,
  ]);
}

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL غير موجود في .env");
  await setupRag(neon(databaseUrl));
  console.log("RAG schema ready for E5 (384) and Mistral (1024). No embeddings generated.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : "تعذر تجهيز الجداول.");
    process.exitCode = 1;
  });
}
