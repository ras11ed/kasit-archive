import "dotenv/config";
import { neon } from "@neondatabase/serverless";

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;

  if (!databaseUrl) {
    throw new Error("DATABASE_URL غير موجود في .env");
  }

  const sql = neon(databaseUrl);

  await sql`
    CREATE TABLE IF NOT EXISTS rag_documents (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      file_name TEXT NOT NULL,
      embedding_model TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'uploaded'
        CHECK (
          status IN (
            'uploaded',
            'parsing',
            'embedding',
            'indexed',
            'failed'
          )
        ),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS rag_chunks (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      document_id UUID NOT NULL
        REFERENCES rag_documents(id) ON DELETE CASCADE,
      chunk_index INTEGER NOT NULL,
      content TEXT NOT NULL,
      location TEXT,
      embedding VECTOR(384) NOT NULL,
      UNIQUE (document_id, chunk_index)
    )
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS rag_chunks_document_idx
    ON rag_chunks (document_id)
  `;

  // سجلات الإحصاءات المستخرجة من الجداول المعتمدة (analytics/records-store.ts)
  await sql`
    CREATE TABLE IF NOT EXISTS analytics_records (
      document_id UUID NOT NULL
        REFERENCES rag_documents(id) ON DELETE CASCADE,
      record_id TEXT NOT NULL,
      record JSONB NOT NULL,
      PRIMARY KEY (document_id, record_id)
    )
  `;

  // نتأكد من أبعاد العمود حتى لو الجدول موجود من قبل
  const columns = await sql`
    SELECT format_type(atttypid, atttypmod) AS column_type
    FROM pg_attribute
    WHERE attrelid = 'rag_chunks'::regclass
      AND attname = 'embedding'
      AND NOT attisdropped
  `;

  const columnType = columns[0]?.column_type;

  if (columnType !== "vector(384)") {
    throw new Error(
      `نوع عمود embedding الحالي: ${columnType}. المطلوب vector(384).`
    );
  }

  console.log("جداول RAG جاهزة ✅");
  console.log("نوع عمود embedding:", columnType);
}

main().catch((error: unknown) => {
  console.error(
    error instanceof Error ? error.message : "تعذر تجهيز الجداول."
  );
  process.exitCode = 1;
});