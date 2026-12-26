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

test("migration requires an explicit target and viewer and defaults to preview", () => {
  assert.throws(() => options(["--provider", "mistral", "--apply"]));
  const args = ["--provider", "mistral", "--viewer", viewer];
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

test("E5 migration, scoped Mistral backfill, search, retry and purge", async (t) => {
  const pg = new PGlite({ extensions: { vector } });
  const previous = neonConfig.fetchFunction;
  const env = { ...process.env };
  t.after(async () => {
    neonConfig.fetchFunction = previous;
    process.env = env;
    await pg.close();
  });
  process.env.DATABASE_URL = "postgresql://test:test@localhost.invalid/offline";
  process.env.MISTRAL_API_KEY = "synthetic";
  process.env.EMBEDDING_PROVIDER = "mistral";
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

  let reject = false,
    revoke = false;
  const requests: string[][] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, "https://api.mistral.ai/v1/embeddings");
    const input: string[] = JSON.parse(String(init.body)).input;
    requests.push(input);
    if (reject) return new Response("private", { status: 403 });
    if (revoke) await pg.query("UPDATE visible SET published=false WHERE document_id=$1", [old]);
    return Response.json({
      data: input.map((s, index) => ({
        index,
        embedding: Array.from({ length: 1024 }, (_, i) => Number(i === (s === "B" ? 1 : 0))),
      })),
    });
  });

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
  const snapshot = async () =>
    (await pg.query("SELECT id,content,embedding::text FROM rag_chunks ORDER BY id")).rows;
  const original = await snapshot();
  const input = { documentId: fresh, fileName: "new.pdf", sections: [{ text: "B", location: "9" }] };
  await assert.rejects(indexDocument(input), /embedding_mistral/);
  assert.equal(requests.length, 0);
  await pg.exec(`
    ALTER TABLE rag_chunks ADD COLUMN embedding_bge_m3 vector(1024);
    ALTER TABLE rag_chunks ADD CONSTRAINT rag_chunks_requires_bge_m3
      CHECK (embedding_bge_m3 IS NOT NULL) NOT VALID;
  `);
  await setupRag(sql);
  await pg.exec("UPDATE rag_chunks SET embedding = embedding");
  await setupRag(sql);
  await pg.query("INSERT INTO analytics_records VALUES ($1,$2,$3)", [old, "record", "{}"]);
  await assert.rejects(pg.query("UPDATE rag_chunks SET embedding = NULL"));
  const plan = options(["--provider", "mistral", "--viewer", viewer]);
  assert.deepEqual(await backfill(sql, plan), { missing: 2, written: 0 });
  await assert.rejects(backfill(sql, { ...plan, document: hidden, apply: true }), /No published/);
  await assert.rejects(searchDocuments("B", [old]), /incomplete/);
  assert.deepEqual(await searchDocuments("B", []), []);
  assert.equal(requests.length, 0);
  const apply = { ...plan, apply: true };
  reject = true;
  await assert.rejects(backfill(sql, apply), /403/);
  reject = false;
  revoke = true;
  await assert.rejects(backfill(sql, apply), /access changed/);
  revoke = false;
  await pg.query("UPDATE visible SET published=true WHERE document_id=$1", [old]);
  assert.deepEqual(await backfill(sql, apply), { missing: 2, written: 2 });
  assert.deepEqual(await backfill(sql, apply), { missing: 0, written: 0 });
  assert.deepEqual(requests, [
    ["A", "B"],
    ["A", "B"],
    ["A", "B"],
  ]);
  assert.deepEqual(await snapshot(), original);
  assert.equal((await pg.query("SELECT * FROM analytics_records")).rows.length, 1);

  reject = true;
  await assert.rejects(indexDocument(input), /403/);
  reject = false;
  assert.equal((await indexDocument(input)).chunksCount, 1);
  const hits = await searchDocuments("B", [old], 1);
  assert.equal(hits[0].documentId, old);
  assert.equal(hits[0].text, "B");
  assert.equal(hits[0].location, "2");
  assert.equal(hits[0].score, 1);
  assert.equal((await searchDocuments("A", [fresh]))[0].fileName, "new.pdf");
  assert(!requests.flat().includes("PRIVATE"));

  await pg.query("INSERT INTO documents VALUES ($1,$2)", [old, "indexing"]);
  await pg.query(
    "UPDATE rag_chunks SET embedding_mistral=NULL WHERE document_id=$1 AND chunk_index=1",
    [old],
  );
  assert.equal(await fillDocumentVectors(sql, old, "mistral", { indexingJob: true }), 1);
  assert.deepEqual(requests.at(-1), ["B"]);
  assert.equal(await fillDocumentVectors(sql, old, "mistral", { indexingJob: true }), 0);
  assert.equal(await fillDocumentVectors(sql, old, "e5", { indexingJob: true }), 0);

  process.env.EMBEDDING_PROVIDER = "e5";
  await assert.rejects(searchDocuments("B", [fresh]), /incomplete/);
  // Exercise the actual E5 adapter and SQL on rollback without a model download.
  const localModel = `
    export function pipeline(task, model) {
      if (model !== 'Xenova/multilingual-e5-small') throw Error('Unexpected E5 model');
      return Object.assign(async input => {
        if (input === 'passage: B' || input === 'query: B') return {data: Array(384).fill(1)};
        if (!input.startsWith('passage: ')) throw Error('Unexpected input');
        const right = /Library|Books/.test(input);
        return {data: Array.from({length: 384}, (_, i) => Number(i === (right ? 1 : 0)))};
      }, {tokenizer: async () => ({input_ids:{dims:[1,4]}})});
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
  t.after(() => hooks.deregister());
  const paidCalls = requests.length;
  await pg.query("INSERT INTO visible VALUES ($1,$2,true)", [viewer, fresh]);
  const rollback = { ...apply, provider: "e5" as const };
  assert.deepEqual(await backfill(sql, rollback), { missing: 1, written: 1 });
  assert.deepEqual(await backfill(sql, rollback), { missing: 0, written: 0 });
  assert.equal((await searchDocuments("B", [fresh]))[0].text, "B");
  const semanticId = "00000000-0000-4000-a000-000000000005";
  const groups = ["Enrollment", "Registration", "Library", "Books"]
    .map((word) => word + " word".repeat(45) + ". ");
  const semantic = await indexDocument({
    documentId: semanticId, fileName: "semantic.pdf",
    sections: [{ text: groups.join(""), location: "7" }],
  });
  assert.equal(semantic.chunksCount, 2);
  const indexed = await pg.query(
    "SELECT content, location, vector_dims(embedding) AS dims, embedding_mistral IS NULL AS no_mistral, embedding_bge_m3 IS NULL AS no_bge FROM rag_chunks WHERE document_id=$1 ORDER BY chunk_index",
    [semanticId],
  );
  assert.deepEqual(indexed.rows, [
    { content: groups[0] + groups[1], location: "7", dims: 384, no_mistral: true, no_bge: true },
    { content: (groups[2] + groups[3]).trimEnd(), location: "7", dims: 384, no_mistral: true, no_bge: true },
  ]);
  assert.equal(requests.length, paidCalls);
  process.env.EMBEDDING_PROVIDER = "mistral";
  assert.equal((await searchDocuments("B", [fresh]))[0].score, 1);
  // A literal Arabic match from an approved document must not be lost
  // to several higher-scoring but irrelevant vector-only matches.
  const distractorIds = Array.from({length: 8}, (_, i) =>
    "00000000-0000-4000-a000-" + String(100 + i).padStart(12, "0"));
  const target = "00000000-0000-4000-a000-000000000200";
  const excluded = "00000000-0000-4000-a000-000000000201";
  const exact = "مدير مركز الإعتماد وضمان الجَودة: اسم تجريبي";
  for (const id of [...distractorIds, target, excluded]) {
    const title = id === target ? "قرار ضمان الجودة.pdf" : "document.pdf";
    await pg.query("INSERT INTO rag_documents VALUES ($1,$2,'mistral-embed','indexed')", [id,title]);
    const keyword = id === target || id === excluded;
    const v = Array.from({length:1024}, (_, i) => Number(i === (keyword ? 1 : 0)));
    await pg.query(
      "INSERT INTO rag_chunks(document_id,chunk_index,content,location,embedding_mistral) VALUES ($1,0,$2,'page 1',$3::vector)",
      [id, keyword ? exact : "Unrelated content", JSON.stringify(v)],
    );
  }
  const hybridHits = await searchDocuments("مين مدير مركز الاعتماد وضمان الجودة", [...distractorIds,target], 1);
  assert.equal(hybridHits[0].documentId,target);
  assert.equal(hybridHits[0].text,exact);
  assert.equal(hybridHits[0].location,"page 1");
  assert.equal(hybridHits[0].score,0); // Original cosine remains intact.
  const scopedHits = await searchDocuments("مين مدير مركز الاعتماد وضمان الجودة", distractorIds, 8);
  assert.equal(scopedHits.length,8);
  assert(scopedHits.every(hit => distractorIds.includes(hit.documentId)));
  assert(!scopedHits.some(hit => hit.documentId === excluded || hit.documentId === target));

  await pg.query("DELETE FROM rag_documents WHERE id=$1", [old]);
  assert.equal(
    (await pg.query("SELECT * FROM rag_chunks WHERE document_id=$1", [old])).rows.length,
    0,
  );
  assert.equal((await pg.query("SELECT * FROM analytics_records")).rows.length, 0);
  await pg.exec("DROP TABLE analytics_records, rag_chunks, rag_documents");
  await setupRag(sql);
  assert.equal((await pg.query("SELECT * FROM rag_chunks")).rows.length, 0);
  await pg.exec("ALTER TABLE rag_chunks ALTER COLUMN embedding_mistral TYPE vector(384)");
  await assert.rejects(setupRag(sql), /Incompatible embedding columns/);
});
