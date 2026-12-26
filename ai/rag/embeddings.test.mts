import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { embeddingProvider, embedText, embedTexts, modelFor } from "./embeddings.ts";

const originalProvider = process.env.EMBEDDING_PROVIDER;
const originalKey = process.env.MISTRAL_API_KEY;

beforeEach(() => {
  delete process.env.EMBEDDING_PROVIDER;
  process.env.MISTRAL_API_KEY = "synthetic-key";
});

afterEach(() => {
  if (originalProvider === undefined) delete process.env.EMBEDDING_PROVIDER;
  else process.env.EMBEDDING_PROVIDER = originalProvider;
  if (originalKey === undefined) delete process.env.MISTRAL_API_KEY;
  else process.env.MISTRAL_API_KEY = originalKey;
});

function entry(index: number, value = 1) {
  return { index, embedding: Array<number>(1024).fill(value) };
}

test("Mistral is the default and an explicit E5 override stays local", () => {
  assert.equal(embeddingProvider(), "mistral");
  process.env.EMBEDDING_PROVIDER = "e5";
  assert.equal(embeddingProvider(), "e5");
  assert.equal(modelFor("e5"), "Xenova/multilingual-e5-small");
  process.env.EMBEDDING_PROVIDER = "mistral";
  assert.equal(embeddingProvider(), "mistral");
  assert.equal(modelFor("mistral"), "mistral-embed");
  process.env.EMBEDDING_PROVIDER = "unknown";
  assert.throws(() => embeddingProvider(), /EMBEDDING_PROVIDER/);
});

test("Mistral takes raw query text and returns one 1024-dimensional vector", async (t) => {
  const question = "كم عدد الطلاب؟";
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, "https://api.mistral.ai/v1/embeddings");
    assert.equal(init.method, "POST");
    const headers = new Headers(init.headers);
    assert.equal(headers.get("authorization"), "Bearer synthetic-key");
    assert.equal(headers.get("content-type"), "application/json");
    assert.ok(init.signal instanceof AbortSignal);
    assert.deepEqual(JSON.parse(String(init.body)), { model: "mistral-embed", input: [question] });
    return Response.json({ data: [entry(0)] });
  });
  assert.deepEqual(await embedText(question, "query"), entry(0).embedding);
});

test("Mistral deduplicates raw document chunks and maps batch-local indexes back to input order", async (t) => {
  const unique = Array.from({ length: 19 }, (_, i) => `نص ${i}`);
  const chunks = [...unique, unique[0], unique[18]];
  const batches: string[][] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    const input: string[] = JSON.parse(String(init.body)).input;
    batches.push(input);
    return Response.json({
      data: input.map((text, i) => entry(i, unique.indexOf(text) + 1)).reverse(),
    });
  });
  const vectors = await embedTexts(chunks, "document", "mistral");
  assert.deepEqual(batches, [unique.slice(0, 16), unique.slice(16)]);
  assert.deepEqual(
    vectors.map((v) => v[0]),
    chunks.map((text) => unique.indexOf(text) + 1),
  );
});

test("empty inputs and missing credentials never incur requests", async (t) => {
  const request = t.mock.method(globalThis, "fetch", async () => assert.fail("unexpected fetch"));
  assert.deepEqual(await embedTexts([], "document", "mistral"), []);
  await assert.rejects(embedText(" ", "query", "e5"), /لنص فارغ/);
  const invalid = [...Array.from({ length: 17 }, (_, i) => String(i)), " "];
  await assert.rejects(embedTexts(invalid, "document", "mistral"), /لنص فارغ/);
  delete process.env.MISTRAL_API_KEY;
  await assert.rejects(embedText("query", "query", "mistral"), /MISTRAL_API_KEY/);
  assert.equal(request.mock.callCount(), 0);
});

test("Mistral rejects missing, duplicate, misindexed, malformed and wrong-size vectors", async (t) => {
  const responses = [
    [entry(0)],
    [entry(0), entry(0)],
    [entry(0), entry(2)],
    [entry(0), { index: 1, embedding: [1] }],
    [entry(0), entry(1, NaN)], // JSON serializes non-finite values as null.
    [entry(0), entry(1, 0)], // Cosine distance is undefined for a zero vector.
  ];
  t.mock.method(globalThis, "fetch", async () => Response.json({ data: responses.shift() }));
  for (const message of [/number/, /index/, /index/, /vector/, /vector/, /vector/]) {
    await assert.rejects(embedTexts(["A", "B"], "document", "mistral"), message);
  }
});

test("Mistral parse failures do not include the raw response", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response("sensitive"));
  await assert.rejects(embedText("query", "query", "mistral"), {
    message: "Unexpected number of Mistral embeddings.",
  });
});

test("Mistral errors stop processing without automatic retries or leaking provider responses", async (t) => {
  const request = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response("sensitive", { status: 503 }),
  );
  await assert.rejects(embedText("query", "query", "mistral"), {
    message: "Mistral embeddings HTTP 503",
  });
  assert.equal(request.mock.callCount(), 1);
});
