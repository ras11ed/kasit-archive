import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { PGlite, type Transaction } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { neon, neonConfig } from "@neondatabase/serverless";
import { options, backfill } from "./backfill.ts";
import { setupRag } from "./setup-rag.ts";
import { indexDocument } from "./index-document.ts";
import { searchDocuments } from "./search-documents.ts";
import { fillDocumentVectors } from "./embedding-store.ts";

const viewer = "00000000-0000-4000-a000-000000000001";
const old = "00000000-0000-4000-a000-000000000002";
const fresh = "00000000-0000-4000-a000-000000000003";
const hidden = "00000000-0000-4000-a000-000000000004";

test("migration requires a viewer, rejects provider switches and defaults to preview", () => {
  assert.throws(() => options(["--apply"]));
  const args = ["--viewer", viewer];
  assert.throws(() => options([...args, "--provider", "mistral"]));
  assert.equal(options(args).apply, false);
  assert.throws(() => options([...args, "--document", "*"]));
  assert.throws(() => options([...args, "--all"]));
  assert.equal(options([...args, "--document", old, "--apply"]).document, old);
});

// Run the real Neon parameterized statements against in-memory Postgres/pgvector.
// The adapter returns text-format values as Neon does over HTTP.
type Query = { query: string; params: string[] };
async function run(db: Transaction, { query, params }: Query) {
  const result = await db.query<unknown[]>(query, params, { rowMode: "array" });
  return {
    fields: result.fields,
    rows: result.rows.map((row) => row.map((v) => (v === null ? null : String(v)))),
  };
}

test("BGE-M3 migration preserves both legacy indexes, enforces scope and supports retries and purge", async (t) => {
  const pg = new PGlite({ extensions: { vector } });
  const previous = neonConfig.fetchFunction;
  const env = { ...process.env };
  t.after(async () => {
    neonConfig.fetchFunction = previous;
    process.env = env;
    await pg.close();
  });
  process.env.DATABASE_URL = "postgresql://test:test@localhost.invalid/offline";
  delete process.env.MISTRAL_API_KEY;
  neonConfig.fetchFunction = async (_url: unknown, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    const data = await pg.transaction(async (tx) => {
      if (!body.queries) return run(tx, body);
      const results = [];
      for (const q of body.queries) results.push(await run(tx, q));
      return { results };
    });
    return Response.json(data);
  };

  let reject = false, revoke = false;
  const inputs: string[] = [];
  const localModel = `
    export function pipeline(task, model) {
      if (model !== 'Xenova/bge-m3') throw Error('Unexpected model');
      return Object.assign(async text => ({data: await globalThis.__testBge(text)}),
        {tokenizer: () => ({input_ids:{dims:[1,4]}})});
    }
  `;
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "@huggingface/transformers") {
        return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(localModel) };
      }
      return next(specifier, context);
    },
  });
  const mocks = globalThis as typeof globalThis & { __testBge?: (text: string) => Promise<number[]> };
  mocks.__testBge = async (text) => {
    inputs.push(text);
    if (reject && text === "B") throw Error("local inference failed");
    if (revoke) await pg.query("UPDATE visible SET published=false WHERE document_id=$1", [old]);
    return Array.from({ length: 1024 }, (_, i) => Number(i === (text.startsWith("B") ? 1 : 0)));
  };
  t.after(() => {
    hooks.deregister();
    delete mocks.__testBge;
  });
  t.mock.method(globalThis, "fetch", async () => assert.fail("unexpected provider request"));

  const sql = neon(process.env.DATABASE_URL);
  await pg.exec(`
    CREATE EXTENSION vector;
    CREATE TABLE documents(id uuid PRIMARY KEY, status text);
    CREATE TABLE visible(viewer uuid, document_id uuid, published boolean);
    CREATE FUNCTION archive_scope(actor uuid) RETURNS TABLE(document_id uuid, published boolean)
      LANGUAGE sql STABLE AS 'SELECT document_id,published FROM visible WHERE viewer=actor';
    CREATE TABLE rag_documents (
      id uuid PRIMARY KEY, file_name text, embedding_model text, status text
    );
    CREATE TABLE rag_chunks (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      document_id uuid REFERENCES rag_documents(id) ON DELETE CASCADE,
      chunk_index int, content text, location text, embedding vector(384) NOT NULL,
      UNIQUE(document_id,chunk_index)
    );
    INSERT INTO visible VALUES
      ('${viewer}','${old}',true), ('${viewer}','${old}',true), ('${viewer}','${hidden}',false);
    INSERT INTO rag_documents VALUES
      ('${old}','old.pdf','Xenova/multilingual-e5-small','indexed'),
      ('${hidden}','other.pdf','Xenova/multilingual-e5-small','indexed');
    INSERT INTO rag_chunks(document_id,chunk_index,content,location,embedding)
      VALUES ('${old}',0,'A','1',array_fill(1,ARRAY[384])::vector),
             ('${old}',1,'B','2',array_fill(2,ARRAY[384])::vector),
             ('${hidden}',0,'PRIVATE','1',array_fill(3,ARRAY[384])::vector);
  `);
  // Simulate the previous release, including a Mistral-only document.
  const legacy = "00000000-0000-4000-a000-000000000005";
  await pg.exec(`
    ALTER TABLE rag_chunks ADD COLUMN embedding_mistral vector(1024);
    ALTER TABLE rag_chunks ALTER COLUMN embedding DROP NOT NULL;
    ALTER TABLE rag_chunks ADD CONSTRAINT rag_chunks_has_embedding
      CHECK (embedding IS NOT NULL OR embedding_mistral IS NOT NULL);
    INSERT INTO rag_documents VALUES ('${legacy}','legacy.pdf','mistral-embed','indexed');
    INSERT INTO rag_chunks(document_id,chunk_index,content,location,embedding_mistral)
      VALUES ('${legacy}',0,'B','3',array_fill(1,ARRAY[1024])::vector);
  `);
  const snapshot = async () =>
    (await pg.query("SELECT id,content,embedding::text,embedding_mistral::text FROM rag_chunks ORDER BY id")).rows;
  const original = await snapshot();
  const input = { documentId: fresh, fileName: "new.pdf", sections: [{ text: "B", location: "9" }] };
  await assert.rejects(indexDocument(input), /embedding_bge_m3/);
  assert.equal(inputs.length, 0);
  await setupRag(sql);
  await setupRag(sql);
  await pg.query("INSERT INTO analytics_records VALUES ($1,$2,$3)", [old, "record", "{}"]);
  await assert.rejects(pg.query("UPDATE rag_chunks SET embedding = NULL"));
  const plan = options(["--viewer", viewer]);
  assert.deepEqual(await backfill(sql, plan), { missing: 2, written: 0 });
  await assert.rejects(backfill(sql, { ...plan, document: hidden, apply: true }), /No published/);
  await assert.rejects(searchDocuments("B", [old]), /incomplete/);
  assert.deepEqual(await searchDocuments("B", []), []);
  assert.equal(inputs.length, 0);
  const apply = { ...plan, apply: true };
  reject = true;
  await assert.rejects(backfill(sql, apply), /inference failed/);
  reject = false;
  revoke = true;
  await assert.rejects(backfill(sql, apply), /access changed/);
  revoke = false;
  await pg.query("UPDATE visible SET published=true WHERE document_id=$1", [old]);
  assert.deepEqual(await backfill(sql, apply), { missing: 2, written: 2 });
  assert.deepEqual(await backfill(sql, apply), { missing: 0, written: 0 });
  assert.deepEqual(inputs, ["A", "B", "A", "B", "A", "B"]);
  await assert.rejects(searchDocuments("B", [old, legacy]), /incomplete/);
  await pg.query("INSERT INTO visible VALUES ($1,$2,true)", [viewer, legacy]);
  assert.deepEqual(await backfill(sql, apply), { missing: 1, written: 1 });
  assert.equal((await searchDocuments("B", [legacy]))[0].score, 1);
  assert.deepEqual(await snapshot(), original);
  assert.equal((await pg.query("SELECT * FROM analytics_records")).rows.length, 1);

  reject = true;
  await assert.rejects(indexDocument(input), /inference failed/);
  reject = false;
  assert.equal((await indexDocument(input)).chunksCount, 1);
  const hits = await searchDocuments("B", [old], 1);
  assert.equal(hits[0].documentId, old);
  assert.equal(hits[0].text, "B");
  assert.equal(hits[0].location, "2");
  assert.equal(hits[0].score, 1);
  assert.equal((await searchDocuments("A", [fresh]))[0].fileName, "new.pdf");
  assert(!inputs.includes("PRIVATE"));

  const [row] = (await pg.query("SELECT embedding_model FROM rag_documents WHERE id=$1", [fresh])).rows;
  assert.deepEqual(row, { embedding_model: "Xenova/bge-m3" });
  await pg.query("INSERT INTO documents VALUES ($1,$2)", [old, "indexing"]);
  assert.equal(await fillDocumentVectors(sql, old, { indexingJob: true }), 0);
  await pg.query("INSERT INTO documents VALUES ($1,$2)", [hidden, "published"]);
  await assert.rejects(fillDocumentVectors(sql, hidden, { indexingJob: true }), /No eligible/);
  assert(!inputs.includes("PRIVATE"));
  await pg.query("DELETE FROM rag_documents WHERE id=$1", [old]);
  assert.equal(
    (await pg.query("SELECT * FROM rag_chunks WHERE document_id=$1", [old])).rows.length,
    0,
  );
  assert.equal((await pg.query("SELECT * FROM analytics_records")).rows.length, 0);
  await pg.exec("DROP TABLE analytics_records, rag_chunks, rag_documents");
  await setupRag(sql);
  assert.equal((await pg.query("SELECT * FROM rag_chunks")).rows.length, 0);
  assert.equal((await indexDocument(input)).chunksCount, 1);
  await pg.exec("DELETE FROM rag_documents");
  await pg.exec("ALTER TABLE rag_chunks ALTER COLUMN embedding_bge_m3 TYPE vector(384)");
  await assert.rejects(setupRag(sql), /Incompatible embedding_bge_m3/);
});
