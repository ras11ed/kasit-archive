import {
  contentHash,
  type ContentReference,
  type ReviewableDocument,
  type ReviewableUnit,
} from "./reviewable-document.js";
import { validateReviewedTables } from "./validate-reviewed-tables.js";

export interface UnitReview {
  documentId: string;
  originalSha256: string;
  unitId: string;
  sourceContentHash: string;
  correctedContent: string;
  reviewerName: string;
  reviewedAt: string;
}

export type UnitApproval =
  | {
      method: "automatic";
      policyVersion: string;
      threshold: number;
    }
  | {
      method: "human";
      reviewerName: string;
      reviewedAt: string;
    };

export interface AcceptedUnit {
  unitId: string;
  reference: ContentReference;
  contentFormat: ReviewableUnit["contentFormat"];
  content: string;
  sourceContentHash: string;
  acceptedContentHash: string;
  sourceScore: number | null;
  approval: UnitApproval;
}

export interface AcceptedDocument {
  schemaVersion: 1;
  documentId: string;
  fileKind: ReviewableDocument["fileKind"];
  source: ReviewableDocument["source"];
  coverage: ReviewableDocument["coverage"];
  status: "accepted";
  acceptedAt: string;
  units: AcceptedUnit[];
}

function validateSheetContent(
  content: string,
  reference: ContentReference,
): void {
  if (reference.kind !== "worksheet" && reference.kind !== "csv_table") {
    throw new Error("Structured cells require a worksheet reference.");
  }

  const sheet = JSON.parse(content);

  if (
    sheet === null ||
    typeof sheet !== "object" ||
    sheet.sheetNumber !== (reference.kind === "worksheet" ? reference.sheetNumber : 1) ||
    sheet.sheetName !== (reference.kind === "worksheet" ? reference.sheetName : reference.tableName) ||
    !Array.isArray(sheet.rows)
  ) {
    throw new Error("Reviewed worksheet does not match its source reference.");
  }

  const rowNumbers = new Set<number>();
  const addresses = new Set<string>();

  for (const row of sheet.rows) {
    if (
      !row ||
      !Number.isSafeInteger(row.rowNumber) ||
      row.rowNumber < 1 ||
      rowNumbers.has(row.rowNumber) ||
      !Array.isArray(row.cells)
    ) {
      throw new Error("Invalid or duplicate worksheet row.");
    }

    rowNumbers.add(row.rowNumber);

    for (const cell of row.cells) {
      const match = typeof cell?.address === "string"
        ? /^([A-Z]+)([1-9]\d*)$/.exec(cell.address)
        : null;

      if (
        !match ||
        Number(match[2]) !== row.rowNumber ||
        addresses.has(cell.address) ||
        typeof cell.text !== "string"
      ) {
        throw new Error("Invalid or duplicate worksheet cell.");
      }

      let column = 0;

      for (const letter of match[1]) {
        column = column * 26 + letter.charCodeAt(0) - 64;
      }

      if (
        !Number.isSafeInteger(column) ||
        column !== cell.columnNumber
      ) {
        throw new Error("Cell address and column number do not match.");
      }

      addresses.add(cell.address);
    }
  }
}

export function acceptDocument(
  document: ReviewableDocument,
  reviews: readonly UnitReview[] = [],
): AcceptedDocument {
  return buildAcceptedDocument(document, reviews, true);
}

/** Read-only provenance replay for already accepted artifacts, not new approval. */
export function rebuildAcceptedDocumentForVerification(
  document: ReviewableDocument,
  reviews: readonly UnitReview[],
): AcceptedDocument {
  return buildAcceptedDocument(document, reviews, false);
}

function buildAcceptedDocument(
  document: ReviewableDocument,
  reviews: readonly UnitReview[],
  validateTables: boolean,
): AcceptedDocument {
  if (
    document.schemaVersion !== 1 ||
    !document.documentId.trim() ||
    !/^[a-f0-9]{64}$/.test(document.source.sha256) ||
    document.units.length === 0
  ) {
    throw new Error("Invalid reviewable document.");
  }

  const unitsById = new Map<string, ReviewableUnit>();

  for (const unit of document.units) {
    if (!unit.unitId.trim() || unitsById.has(unit.unitId)) {
      throw new Error("Invalid or duplicate content unit.");
    }

    if (contentHash(unit.content) !== unit.sourceContentHash) {
      throw new Error(`Source content changed: ${unit.unitId}`);
    }

    unitsById.set(unit.unitId, unit);
  }

  const reviewsById = new Map<string, UnitReview>();

  for (const review of reviews) {
    const unit = unitsById.get(review.unitId);

    if (!unit || reviewsById.has(review.unitId)) {
      throw new Error("Unexpected or duplicate unit review.");
    }

    if (
      review.documentId !== document.documentId ||
      review.originalSha256 !== document.source.sha256 ||
      review.sourceContentHash !== unit.sourceContentHash
    ) {
      throw new Error(`Review does not match its source: ${review.unitId}`);
    }

    if (
      !review.reviewerName.trim() ||
      !Number.isFinite(Date.parse(review.reviewedAt)) ||
      !review.correctedContent.trim()
    ) {
      throw new Error(`Incomplete human review: ${review.unitId}`);
    }

    reviewsById.set(review.unitId, review);
  }

  const units = document.units.map((unit): AcceptedUnit => {
    const review = reviewsById.get(unit.unitId);
    let content: string;
    let approval: UnitApproval;

    if (review) {
      content = review.correctedContent;

      approval = {
        method: "human",
        reviewerName: review.reviewerName.trim(),
        reviewedAt: review.reviewedAt,
      };
    } else {
      if (unit.reviewStatus !== "auto_accepted") {
        throw new Error(`Missing human approval: ${unit.unitId}`);
      }

      const imagePolicy =
        document.fileKind === "docx" &&
        unit.reference.kind === "embedded_image"
          ? unit.ocrPolicy
          : undefined;

      const threshold = imagePolicy
        ? imagePolicy.threshold
        : document.threshold;

      const policyVersion = imagePolicy
        ? imagePolicy.policyVersion
        : document.policyVersion;

      const score = unit.score;

      if (
        (
          policyVersion !== "ocr-block-min-average-v1" &&
          policyVersion !== "ocr-block-min-average-v2"
        ) ||
        threshold === null ||
        !Number.isFinite(threshold) ||
        threshold <= 0 ||
        threshold > 1 ||
        score === null ||
        !Number.isFinite(score) ||
        score < threshold ||
        score > 1 ||
        unit.reasons.length > 0 ||
        !unit.content.trim()
      ) {
        throw new Error(`Automatic acceptance is not valid: ${unit.unitId}`);
      }

      content = unit.content;

      approval = {
        method: "automatic",
        policyVersion,
        threshold,
      };
    }

    if (unit.contentFormat === "structured_cells") {
      validateSheetContent(content, unit.reference);
    }
    if (validateTables) validateReviewedTables(unit, content);

    return {
      unitId: unit.unitId,
      reference: { ...unit.reference },
      contentFormat: unit.contentFormat,
      content,
      sourceContentHash: unit.sourceContentHash,
      acceptedContentHash: contentHash(content),
      sourceScore: unit.score,
      approval,
    };
  });

  return {
    schemaVersion: 1,
    documentId: document.documentId,
    fileKind: document.fileKind,
    source: { ...document.source },
    coverage: document.coverage ? { ...document.coverage } : null,
    status: "accepted",
    acceptedAt: new Date().toISOString(),
    units,
  };
}
