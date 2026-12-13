import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { processFile } from "../src/process-file.js";
import { saveProcessingResult } from "../src/save-processing-result.js";
import { completeStoredReview } from "../src/accept-document-cli.js";
import { contentHash } from "../src/reviewable-document.js";

async function samplePackage(context: TestContext, score = 0.8) {
  const root = await mkdtemp(join(tmpdir(), "kasit-review-"));
  context.after(() => rm(root, { recursive: true, force: true }));

  const data = await sharp({
    create: {
      width: 8,
      height: 8,
      channels: 3,
      background: "white",
    },
  }).png().toBuffer();

  const result = await processFile(
    {
      documentId: "stored-review-test",
      fileName: "sample.png",
      data,
    },
    {
      limits: {
        maxFileBytes: 1000000,
        maxPages: 10,
        maxImagePixels: 1024,
        docx: {
          maxImages: 10,
          maxTotalImageBytes: 1000000,
        },
        xlsx: {
          maxSheets: 10,
          maxRowsPerSheet: 100,
          maxColumnsPerSheet: 20,
          maxCells: 1000,
        },
      },
      reviewThreshold: 0.9,
      ocrProvider: {
        name: "offline-test",
        async extractPdf() {
          throw new Error("Unexpected PDF OCR request.");
        },
        async extractImage() {
          return {
            model: "offline-test",
            pages: [{
              pageNumber: 1,
              markdown: "النص المستخرج",
              tables: [],
              blocks: [{
                type: "text",
                confidenceScores: {
                  averageContentConfidenceScore: score,
                },
              }],
            }],
          };
        },
      },
    },
  );

  const saved = await saveProcessingResult(result, data, root);
  return { root, saved };
}

test("requires human acceptance even with high confidence", async context => {
  const { saved } = await samplePackage(context, 0.95);
  await assert.rejects(completeStoredReview(saved.outputDirectory), /Human approval is required/);
  const result = await completeStoredReview(saved.outputDirectory, { reviewerName: "Fixture reviewer" });

  assert.equal(result.accepted.status, "accepted");
  assert.equal(result.accepted.units[0].approval.method, "human");
  assert.ok(saved.reviewRequestPath);

  const stored = JSON.parse(await readFile(result.acceptedPath, "utf8"));
  assert.equal(stored.units[0].content, "النص المستخرج");
});

test("blocks pending content without explicit human approval", async context => {
  const { saved } = await samplePackage(context);

  await assert.rejects(
    completeStoredReview(saved.outputDirectory),
    /Human approval is required/,
  );
});

test("accepts corrected content and completes its review request", async context => {
  const { saved } = await samplePackage(context);
  const corrected = "النص المصحح بعد المقارنة بالأصل";

  await writeFile(
    join(saved.outputDirectory, "page-1-review.md"),
    corrected,
    "utf8",
  );

  const result = await completeStoredReview(
    saved.outputDirectory,
    { reviewerName: "Test reviewer" },
  );

  assert.equal(result.accepted.units[0].approval.method, "human");
  assert.equal(result.accepted.units[0].content, corrected);
  assert.equal(
    result.accepted.units[0].acceptedContentHash,
    contentHash(corrected),
  );

  const snapshot = JSON.parse(
    await readFile(saved.reviewablePath, "utf8"),
  );

  assert.equal(snapshot.units[0].content, "النص المستخرج");

  assert.ok(saved.reviewRequestPath);
  const request = JSON.parse(
    await readFile(saved.reviewRequestPath, "utf8"),
  );

  assert.equal(request.status, "completed");
  assert.ok(request.acceptedFile);

  await assert.rejects(
    completeStoredReview(
      saved.outputDirectory,
      { reviewerName: "Test reviewer" },
    ),
    /already been completed/,
  );
});

test("rejects an original changed before approval", async context => {
  const { saved } = await samplePackage(context);

  await writeFile(saved.originalPath, Uint8Array.of(1, 2, 3));

  await assert.rejects(
    completeStoredReview(
      saved.outputDirectory,
      { reviewerName: "Test reviewer" },
    ),
    /original does not match/,
  );
});

test("rejects review paths outside the document folder", async context => {
  const { root, saved } = await samplePackage(context);

  await writeFile(
    join(root, "outside.txt"),
    "Outside fixture must not become reviewed content.",
    "utf8",
  );

  const document = JSON.parse(
    await readFile(saved.reviewablePath, "utf8"),
  );

  document.units[0].reviewFile = "../outside.txt";

  const changedSnapshot = JSON.stringify(document, null, 2);
  await writeFile(saved.reviewablePath, changedSnapshot, "utf8");

  assert.ok(saved.reviewRequestPath);
  const request = JSON.parse(
    await readFile(saved.reviewRequestPath, "utf8"),
  );

  request.items[0].extractedFile = "../outside.txt";
  request.reviewableSha256 = createHash("sha256")
    .update(changedSnapshot, "utf8")
    .digest("hex");

  await writeFile(
    saved.reviewRequestPath,
    JSON.stringify(request, null, 2),
    "utf8",
  );

  await assert.rejects(
    completeStoredReview(
      saved.outputDirectory,
      { reviewerName: "Test reviewer" },
    ),
    /Invalid stored file name/,
  );
});
