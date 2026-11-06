import { exportIndexDocument } from "./export-index-document-cli.js";
import { createHash, randomUUID } from "node:crypto";
import { readFile, realpath, rename, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { acceptDocument, type UnitReview } from "./accept-document.js";
import {
  parseReviewableDocument,
  reviewRequestSchema,
} from "./document-schemas.js";

function fingerprint(data: Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

async function readStoredFile(folder: string, name: string) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(name)) {
    throw new Error("Invalid stored file name.");
  }

  const target = await realpath(resolve(folder, name));

  if (dirname(target) !== folder) {
    throw new Error("Stored file must remain inside the document folder.");
  }

  return readFile(target);
}

export async function completeStoredReview(
  folderPath: string,
  humanApproval?: { reviewerName: string },
) {
  const folder = await realpath(resolve(folderPath));
  const reviewableFile = "reviewable-document.json";
  const reviewableBytes = await readStoredFile(folder, reviewableFile);

  const document = parseReviewableDocument(
    JSON.parse(reviewableBytes.toString("utf8")),
  );

  const original = await readStoredFile(
    folder,
    document.source.storedFile,
  );

  if (
    fingerprint(original) !== document.source.sha256 ||
    original.byteLength !== document.source.sizeBytes
  ) {
    throw new Error("Stored original does not match its recorded fingerprint.");
  }

  const reviews: UnitReview[] = [];
  let request:
    ReturnType<typeof reviewRequestSchema.parse> | undefined;

  if (document.reviewStatus === "pending_review") {
    if (!humanApproval?.reviewerName.trim()) {
      throw new Error(
        "Human approval is required after reviewing the extracted files.",
      );
    }

    const requestBytes = await readStoredFile(
      folder,
      "review-request.json",
    );

    request = reviewRequestSchema.parse(
      JSON.parse(requestBytes.toString("utf8")),
    );

    if (request.status !== "open") {
      throw new Error("This review request has already been completed.");
    }

    if (
      request.documentId !== document.documentId ||
      request.fileKind !== document.fileKind ||
      request.originalFile !== document.source.storedFile ||
      request.originalSha256 !== document.source.sha256 ||
      request.reviewableFile !== reviewableFile ||
      request.reviewableSha256 !== fingerprint(reviewableBytes) ||
      request.policyVersion !== document.policyVersion ||
      request.threshold !== document.threshold ||
      request.score !== document.score
    ) {
      throw new Error("Review request does not match the saved document.");
    }

    const pending = document.units.filter(
      unit => unit.reviewStatus === "pending_review",
    );

    const items = new Map(
      request.items.map(item => [item.unitId, item]),
    );

    if (
      items.size !== request.items.length ||
      items.size !== pending.length
    ) {
      throw new Error("Review request has missing or duplicate units.");
    }

    const reviewedAt = new Date().toISOString();

    for (const unit of pending) {
      const item = items.get(unit.unitId);

      if (
        !item ||
        !unit.reviewFile ||
        item.extractedFile !== unit.reviewFile ||
        item.contentFormat !== unit.contentFormat ||
        item.sourceContentHash !== unit.sourceContentHash ||
        JSON.stringify(item.ocrPolicy) !==
          JSON.stringify(unit.ocrPolicy) ||
        JSON.stringify(item.reference) !== JSON.stringify(unit.reference)
      ) {
        throw new Error(`Review item does not match: ${unit.unitId}`);
      }

      const correctedBytes = await readStoredFile(folder, unit.reviewFile);
      const correctedContent = correctedBytes
        .toString("utf8")
        .replace(/^\uFEFF/, "");

      reviews.push({
        documentId: document.documentId,
        originalSha256: document.source.sha256,
        unitId: unit.unitId,
        sourceContentHash: unit.sourceContentHash,
        correctedContent,
        reviewerName: humanApproval.reviewerName.trim(),
        reviewedAt,
      });
    }
  }

  const accepted = acceptDocument(document, reviews);
  const acceptedFile = `accepted-${randomUUID()}.json`;
  const acceptedPath = resolve(folder, acceptedFile);

  await writeFile(
    acceptedPath,
    JSON.stringify({
      ...accepted,
      reviewableFile,
      reviewableSha256: fingerprint(reviewableBytes),
      reviewRequestFile: request ? "review-request.json" : null,
    }, null, 2),
    { encoding: "utf8", flag: "wx" },
  );

  if (request) {
    const temporaryPath = resolve(
      folder,
      `review-request-${randomUUID()}.tmp.json`,
    );

    await writeFile(
      temporaryPath,
      JSON.stringify({
        ...request,
        status: "completed",
        acceptedFile,
        completedAt: accepted.acceptedAt,
      }, null, 2),
      { encoding: "utf8", flag: "wx" },
    );

    await rename(
      temporaryPath,
      resolve(folder, "review-request.json"),
    );
  }

  const indexExport = await exportIndexDocument(acceptedPath);

  return { accepted, acceptedPath, indexExport };
}

export async function runAcceptanceCli(
  args: readonly string[] = process.argv.slice(2),
) {
  const [folder, reviewerName, approval] = args;

  if (
    !folder?.trim() ||
    (args.length !== 1 && args.length !== 3) ||
    (args.length === 3 &&
      (!reviewerName?.trim() || approval !== "--approve"))
  ) {
    throw new Error(
      "Usage: accept-document-cli.ts <result-folder> " +
      '[reviewer-name --approve]',
    );
  }

  const result = await completeStoredReview(
    folder,
    args.length === 3 ? { reviewerName: reviewerName! } : undefined,
  );

  const methods = [...new Set(
    result.accepted.units.map(unit => unit.approval.method),
  )];

  console.log(`Acceptance methods: ${methods.join(", ")}`);
  console.log(`Accepted file: ${result.acceptedPath}`);

  console.log(`Sections: ${result.indexExport.input.sections.length}`);
  console.log(`Index input file: ${result.indexExport.outputPath}`);
  console.log("Prepared for indexing. No embedding request was made.");
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  runAcceptanceCli().catch((error: unknown) => {
    console.error(
      error instanceof Error ? error.message : "Acceptance failed.",
    );
    process.exitCode = 1;
  });
}

