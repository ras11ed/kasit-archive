import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { S3Client, PutObjectCommand, GetObjectCommand } from "@aws-sdk/client-s3";

test("Railway can recover the latest review after losing local results", async t => {
  // This test runs in its own process. Never use a real bucket.
  delete process.env.FIKR_HOSTED;
  delete process.env.RAILWAY_SERVICE_ID;
  Object.assign(process.env, {
    R2_BUCKET_NAME: "test", R2_ENDPOINT: "https://storage.invalid",
    R2_ACCESS_KEY_ID: "test", R2_SECRET_ACCESS_KEY: "test",
  });
  const objects = new Map<string, Uint8Array>();
  t.mock.method(S3Client.prototype, "send", async (cmd: PutObjectCommand | GetObjectCommand) => {
    const key = cmd.input.Key!;
    if (cmd instanceof PutObjectCommand) {
      objects.set(key, cmd.input.Body as Uint8Array);
      return {};
    }
    if (!objects.has(key)) throw Object.assign(new Error(), { name: "NoSuchKey" });
    return { Body: { transformToByteArray: async () => objects.get(key) } };
  });
  const { persist, restore } = await import("./results-store.ts");
  const source = await mkdtemp(join(tmpdir(), "review-test-"));
  t.after(() => rm(source, { force: true, recursive: true }));
  const root = join(source, "new-volume");
  const page = "page-1-review.md";
  await writeFile(join(source, page), "initial");
  await persist("doc", source);
  assert.equal(objects.size, 0);
  process.env.RAILWAY_SERVICE_ID = "test-service";
  await persist("doc", source);
  await writeFile(join(source, page), "تقرير التدريب 2026");
  await persist("doc", source);
  assert.equal(objects.size, 1);
  assert.equal(await restore("other", root), null);
  const restored = await restore("doc", root);
  assert.ok(restored);
  assert.equal(await readFile(join(restored, page), "utf8"), "تقرير التدريب 2026");
});
