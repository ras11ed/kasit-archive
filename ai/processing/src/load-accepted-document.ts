import { createHash } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  rebuildAcceptedDocumentForVerification,
  type UnitReview,
} from "./accept-document.js";
import { parseAcceptedDocument } from "./accepted-document-schema.js";
import {
  parseReviewableDocument,
  reviewRequestSchema,
} from "./document-schemas.js";

function fingerprint(data: Uint8Array): string {
  return createHash("sha256")
    .update(data)
    .digest("hex");
}

async function readStoredFile(
  folder: string,
  name: string,
): Promise<Buffer> {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(name)) {
    throw new Error("Invalid stored file name.");
  }

  const target = await realpath(resolve(folder, name));

  if (dirname(target) !== folder) {
    throw new Error(
      "Stored file must remain inside its document folder.",
    );
  }

  return readFile(target);
}

export async function loadAcceptedDocumentWithBytes(
  acceptedFilePath: string,
) {
  const absolutePath = await realpath(
    resolve(acceptedFilePath),
  );

  const folder = dirname(absolutePath);
  const acceptedFile = basename(absolutePath);

  const acceptedBytes = await readStoredFile(
    folder,
    acceptedFile,
  );

  const document = parseAcceptedDocument(
    JSON.parse(acceptedBytes.toString("utf8")),
  );

  const original = await readStoredFile(
    folder,
    document.source.storedFile,
  );

  if (
    fingerprint(original) !== document.source.sha256 ||
    original.byteLength !== document.source.sizeBytes
  ) {
    throw new Error(
      "Stored original changed after processing.",
    );
  }

  const baselineBytes = await readStoredFile(
    folder,
    document.reviewableFile,
  );

  if (
    fingerprint(baselineBytes) !==
    document.reviewableSha256
  ) {
    throw new Error(
      "Reviewable snapshot changed after acceptance.",
    );
  }

  const baseline = parseReviewableDocument(
    JSON.parse(baselineBytes.toString("utf8")),
  );

  const reviews: UnitReview[] = [];

  for (const unit of document.units) {
    if (unit.approval.method !== "human") {
      continue;
    }

    reviews.push({
      documentId: document.documentId,
      originalSha256: document.source.sha256,
      unitId: unit.unitId,
      sourceContentHash: unit.sourceContentHash,
      correctedContent: unit.content,
      reviewerName: unit.approval.reviewerName,
      reviewedAt: unit.approval.reviewedAt,
    });
  }

  // Verify the recorded approval without applying a newer structural policy
  // retrospectively to previously accepted documents. New approvals use
  // acceptDocument(), which always validates the current table structure.
  const rebuilt = rebuildAcceptedDocumentForVerification(baseline, reviews);

  if (
    rebuilt.documentId !== document.documentId ||
    rebuilt.fileKind !== document.fileKind ||
    !isDeepStrictEqual(rebuilt.source, document.source) ||
    !isDeepStrictEqual(rebuilt.coverage, document.coverage) ||
    !isDeepStrictEqual(rebuilt.units, document.units)
  ) {
    throw new Error(
      "Accepted document does not match its reviewable source.",
    );
  }

  if (reviews.length > 0) {
    if (
      document.reviewRequestFile !==
      "review-request.json"
    ) {
      throw new Error(
        "Human approval requires its completed review request.",
      );
    }

    const requestBytes = await readStoredFile(
      folder,
      document.reviewRequestFile,
    );

    const request = reviewRequestSchema.parse(
      JSON.parse(requestBytes.toString("utf8")),
    );

    if (
      request.status !== "completed" ||
      request.acceptedFile !== acceptedFile ||
      request.documentId !== document.documentId ||
      request.originalSha256 !== document.source.sha256 ||
      request.reviewableFile !== document.reviewableFile ||
      request.reviewableSha256 !== document.reviewableSha256
    ) {
      throw new Error(
        "Human review request does not match acceptance.",
      );
    }
  } else if (document.reviewRequestFile !== null) {
    throw new Error(
      "Unexpected human review request for automatic acceptance.",
    );
  }

  return {
    document,
    acceptedBytes,
    acceptedPath: absolutePath,
  };
}

export async function loadAcceptedDocument(
  acceptedFilePath: string,
) {
  const { document } = await loadAcceptedDocumentWithBytes(
    acceptedFilePath,
  );

  return document;
}
