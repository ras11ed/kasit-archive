import { createHash, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { processFile } from "./process-file.js";
import { createReviewableDocument } from "./reviewable-document.js";
import { assessNativeQuality } from "./assess-native-quality.js";

type ProcessedFile = Awaited<ReturnType<typeof processFile>>;

function fingerprint(data: Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

async function writeJson(path: string, value: unknown) {
  await writeFile(
    path,
    JSON.stringify(value, null, 2),
    { encoding: "utf8", flag: "wx" },
  );
}

export async function saveProcessingResult(
  result: ProcessedFile,
  originalData: Uint8Array,
  resultsRoot = resolve("results"),
) {
  if (
    fingerprint(originalData) !== result.document.source.sha256 ||
    originalData.byteLength !== result.document.source.sizeBytes
  ) {
    throw new Error("Original file does not match the processing result.");
  }

  if (!/^[a-z0-9]{1,12}$/i.test(result.extension)) {
    throw new Error("Invalid original file extension.");
  }
  const qualityAssessment = await assessNativeQuality(
    result,
    originalData,
  );
  const originalFile = `original.${result.extension}`;
  const reviewable = createReviewableDocument(result, originalFile);
  const reviewableFile = "reviewable-document.json";
  const reviewableText = JSON.stringify(reviewable, null, 2);

  const root = resolve(resultsRoot);
  await mkdir(root, { recursive: true });

  // Keep this name out of the resolve() call: Netlify's bundler reads an inline
  // `document-${...}` path as the glob document-*, matches document-schemas.ts and
  // overwrites the compiled server entry with it.
  const folderName = ["document", randomUUID()].join("-");
  const outputDirectory = resolve(root, folderName);
  await mkdir(outputDirectory);

  const originalPath = resolve(outputDirectory, originalFile);
  await writeFile(originalPath, originalData, { flag: "wx" });

  const assetReferences = [];

  if (result.assets.length > 0) {
    await mkdir(resolve(outputDirectory, "assets"));
  }

  for (const [index, asset] of result.assets.entries()) {
    const storedFile = `assets/asset-${index + 1}.bin`;

    await writeFile(
      resolve(outputDirectory, storedFile),
      asset.data,
      { flag: "wx" },
    );

    assetReferences.push({
      assetId: asset.assetId,
      mimeType: asset.mimeType,
      storedFile,
      sizeBytes: asset.data.byteLength,
      sha256: fingerprint(asset.data),
    });
  }

  await writeFile(
    resolve(outputDirectory, reviewableFile),
    reviewableText,
    { encoding: "utf8", flag: "wx" },
  );

  const items = [];

  for (const unit of reviewable.units) {
    if (unit.reviewStatus !== "pending_review") {
      continue;
    }

    if (!unit.reviewFile) {
      throw new Error("A pending unit is missing its review file.");
    }

    await writeFile(
      resolve(outputDirectory, unit.reviewFile),
      unit.content,
      { encoding: "utf8", flag: "wx" },
    );

    items.push({
      unitId: unit.unitId,
      reference: unit.reference,
      extractedFile: unit.reviewFile,
      contentFormat: unit.contentFormat,
      sourceContentHash: unit.sourceContentHash,
      score: unit.score,
      ocrPolicy: unit.ocrPolicy,
      reasons: unit.reasons,
      regions: unit.regions,
    });
  }

  const reviewRequestFile =
    reviewable.reviewStatus === "pending_review"
      ? "review-request.json"
      : null;

  if (reviewRequestFile) {
    await writeJson(resolve(outputDirectory, reviewRequestFile), {
      schemaVersion: 1,
      documentId: reviewable.documentId,
      fileKind: reviewable.fileKind,
      status: "open",
      originalFile,
      originalSha256: reviewable.source.sha256,
      resultFile: "document.json",
      reviewableFile,
      reviewableSha256: fingerprint(Buffer.from(reviewableText, "utf8")),
      policyVersion: reviewable.policyVersion,
      threshold: reviewable.threshold,
      score: reviewable.score,
      items,
    });
  }

  const qualityAssessmentFile = qualityAssessment
    ? "quality-assessment.json"
    : null;

  const qualityAssessmentPath = qualityAssessmentFile
    ? resolve(outputDirectory, qualityAssessmentFile)
    : null;

  if (qualityAssessmentPath) {
    await writeJson(
      qualityAssessmentPath,
      qualityAssessment,
    );
  }

  const documentPath = resolve(outputDirectory, "document.json");

  await writeJson(documentPath, {
    ...result.document,
    fileKind: result.kind,
    source: reviewable.source,
    assets: assetReferences,
    reviewableFile,
    reviewRequestFile,
    qualityAssessmentFile,
  });

  return {
    outputDirectory,
    documentPath,
    originalPath,
    reviewablePath: resolve(outputDirectory, reviewableFile),
    reviewRequestPath: reviewRequestFile
      ? resolve(outputDirectory, reviewRequestFile)
      : null,
    qualityAssessmentPath,
  };
}
