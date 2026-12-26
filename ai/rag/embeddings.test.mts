import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { EMBEDDING_MODEL, embedText, embedTexts } from "./embeddings.ts";

test("empty or partially invalid batches are rejected before loading any model", async () => {
  assert.deepEqual(await embedTexts([]), []);
  await assert.rejects(embedText(" "), /لنص فارغ/);
  await assert.rejects(embedTexts(["valid", " "]), /لنص فارغ/);
});

test("local BGE-M3 uses normalized CLS, no prefixes and one model for both purposes", async (t) => {
  const mock = `
    let calls = 0;
    export async function pipeline(task, model, options) {
      if (task !== 'feature-extraction' || model !== 'Xenova/bge-m3' ||
          options.dtype !== 'q8' || options.device !== 'cpu') throw Error('Wrong model');
      if (++calls === 1) throw Error('download interrupted');
      if (calls > 2) throw Error('Expected a single cached model');
      let runs = 0;
      return Object.assign(async (text, opts) => {
        if (opts.pooling !== 'cls' || !opts.normalize || /^(query|passage):/.test(text))
          throw Error('Wrong input or pooling');
        if (text === 'invalid') return {data:[1,2]};
        const data = new Float32Array(1024);
        data[0] = text === 'zero' ? 0 : text === 'nan' ? NaN : ++runs;
        return {data};
      }, {tokenizer: (s,opts) => {
        if (opts.truncation !== false) throw Error('Unexpected truncation');
        return {input_ids:{dims:[1,s.length]}};
      }});
    }
  `;
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "@huggingface/transformers") {
        return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(mock) };
      }
      return next(specifier, context);
    },
  });
  t.after(() => hooks.deregister());
  t.mock.method(globalThis, "fetch", async () => assert.fail("unexpected provider call"));
  assert.equal(EMBEDDING_MODEL, "Xenova/bge-m3");
  await assert.rejects(embedText("retry"), /download interrupted/);
  const batch = await embedTexts(["سؤال", "passage", "سؤال"]);
  assert.deepEqual(batch.map((v) => v[0]), [1, 2, 1]);
  assert.equal((await embedText("x".repeat(8192))).length, 1024);
  await assert.rejects(embedText("x".repeat(8193)), /8192/);
  for (const text of ["invalid", "zero", "nan"]) await assert.rejects(embedText(text), /غير صالح/);
});
