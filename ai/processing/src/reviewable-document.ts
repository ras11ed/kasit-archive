import { createHash } from "node:crypto";
import type { processFile } from "./process-file.js";

type ProcessedFile = Awaited<ReturnType<typeof processFile>>;

export type ContentReference =
  | { kind: "pdf_page"; pageNumber: number }
  | { kind: "image"; pageNumber: 1 }
  | { kind: "document_body" }
  | {
      kind: "embedded_image";
      imageId: string;
      sourceSha256: string;
      parentUnitId: string;
      sourcePart: string;
      imageIndex: number;
    }
  | {
      kind: "document_part";
      partKind: "header" | "footer";
      sourcePart: string;
    }
  | { kind: "worksheet"; sheetNumber: number; sheetName: string }
  | { kind: "csv_table"; tableName: string };

export interface ReviewableUnit {
  unitId: string;
  reference: ContentReference;
  contentFormat:
    | "plain_text"
    | "markdown"
    | "html"
    | "structured_cells";
  content: string;
  sourceContentHash: string;
  reviewStatus: "pending_review" | "auto_accepted";
  reviewFile: string | null;
  score: number | null;
  reasons: string[];
  regions: unknown[];
  ocrPolicy?: {
    policyVersion:
      | "ocr-block-min-average-v1"
      | "ocr-block-min-average-v2";
    threshold: number;
  };
}

export interface ReviewableDocument {
  schemaVersion: 1;
  documentId: string;
  fileKind: ProcessedFile["kind"];
  source: {
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    sha256: string;
    storedFile: string;
  };
  policyVersion: string;
  threshold: number | null;
  score: number | null;
  reviewStatus: "pending_review" | "auto_accepted";
  coverage: Record<string, boolean> | null;
  units: ReviewableUnit[];
}

export function contentHash(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

function createUnit(
  input: Omit<ReviewableUnit, "sourceContentHash">,
): ReviewableUnit {
  return {
    ...input,
    sourceContentHash: contentHash(input.content),
  };
}

export function createReviewableDocument(
  result: ProcessedFile,
  originalFile: string,
): ReviewableDocument {
  const units: ReviewableUnit[] = [];
  let coverage: Record<string, boolean> | null = null;

  if (result.kind === "pdf" || result.kind === "image") {
    for (const page of result.document.pages) {
      units.push(createUnit({
        unitId: `page-${page.pageNumber}`,
        reference: result.kind === "pdf"
          ? { kind: "pdf_page", pageNumber: page.pageNumber }
          : { kind: "image", pageNumber: 1 },
        contentFormat:
          page.contentFormat === "plain_text"
            ? "plain_text"
            : "markdown",
        content: page.markdown,
        reviewStatus: page.reviewStatus,
        reviewFile: page.reviewStatus === "pending_review"
          ? `page-${page.pageNumber}-review.md`
          : null,
        score: page.reviewAssessment.score,
        reasons: [...page.reviewAssessment.reasons],
        regions: page.reviewAssessment.regions.filter(
          region => region.requiresHumanReview,
        ),
      }));
    }
  } else if (result.kind === "docx") {
    coverage = { ...result.document.content.coverage };

    const content = result.document.content;

    if (content.html.trim()) {
      units.push(createUnit({
        unitId: "document-body",
        reference: { kind: "document_body" },
        contentFormat: "html",
        content: content.html,
        reviewStatus: "pending_review",
        reviewFile: "body-review.html.txt",
        score: null,
        reasons: [...result.document.review.reasons],
        regions: [],
      }));
    }

    for (const part of content.parts) {
      if (!part.html.trim()) continue;

      units.push(createUnit({
        unitId: part.partId,
        reference: {
          kind: "document_part",
          partKind: part.kind,
          sourcePart: part.sourcePart,
        },
        contentFormat: "html",
        content: part.html,
        reviewStatus: "pending_review",
        reviewFile: part.partId + "-review.html.txt",
        score: null,
        reasons: [...result.document.review.reasons],
        regions: [],
      }));
    }
    for (const image of content.imageOcr) {
      const assessment = image.ocr.reviewAssessment;
      const pending = image.ocr.reviewStatus === "pending_review";

      units.push(createUnit({
        unitId: image.unitId,
        reference: {
          kind: "embedded_image",
          imageId: image.imageId,
          sourceSha256: image.sourceSha256,
          ...image.location,
        },
        contentFormat: "markdown",
        content: image.ocr.markdown,
        reviewStatus: image.ocr.reviewStatus,
        reviewFile: pending
          ? image.unitId + "-review.md"
          : null,
        score: assessment.score,
        reasons: [...assessment.reasons],
        regions: assessment.regions.filter(
          region => region.requiresHumanReview,
        ),
        ocrPolicy: {
          policyVersion: image.policyVersion,
          threshold: content.imageOcrThreshold,
        },
      }));
    }
  } else if (result.kind === "xlsx") {
    coverage = { ...result.document.content.coverage };

    for (const sheet of result.document.content.sheets) {
      units.push(createUnit({
        unitId: `sheet-${sheet.sheetNumber}`,
        reference: {
          kind: "worksheet",
          sheetNumber: sheet.sheetNumber,
          sheetName: sheet.sheetName,
        },
        contentFormat: "structured_cells",
        content: JSON.stringify(sheet, null, 2),
        reviewStatus: "pending_review",
        reviewFile: `sheet-${sheet.sheetNumber}-review.json`,
        score: null,
        reasons: [...result.document.review.reasons],
        regions: [],
      }));
    }
  }

  if (result.kind === "csv") {
    const content = result.document.content;
    coverage = { ...content.coverage };

    units.push(createUnit({
      unitId: "csv-table",
      reference: {
        kind: "csv_table",
        tableName: content.table.sheetName,
      },
      contentFormat: "structured_cells",
      content: JSON.stringify(content.table, null, 2),
      reviewStatus: "pending_review",
      reviewFile: "csv-review.json",
      score: null,
      reasons: [...result.document.review.reasons],
      regions: [],
    }));
  }

  if (units.length === 0) {
    throw new Error("No reviewable content was produced.");
  }

  const requiresReview = units.some(
    unit => unit.reviewStatus === "pending_review",
  );

  if (requiresReview !== result.document.review.requiresHumanReview) {
    throw new Error("Document and content review decisions do not match.");
  }

  return {
    schemaVersion: 1,
    documentId: result.document.documentId,
    fileKind: result.kind,
    source: {
      ...result.document.source,
      storedFile: originalFile,
    },
    policyVersion: result.document.review.policyVersion,
    threshold: result.document.review.threshold,
    score: result.document.review.score,
    reviewStatus: requiresReview ? "pending_review" : "auto_accepted",
    coverage,
    units,
  };
}
