import { z } from "zod";
import {
  contentHash,
  type ReviewableDocument,
} from "./reviewable-document.js";

export const hashSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const scoreSchema = z.number().min(0).max(1).nullable();

export const ocrPolicySchema = z.object({
  policyVersion: z.enum([
    "ocr-block-min-average-v1",
    "ocr-block-min-average-v2",
    "ocr-human-review-v3",
  ]),
  threshold: z.number().gt(0).max(1),
});

export const contentReferenceSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("pdf_page"),
    pageNumber: z.number().int().positive(),
  }),
  z.object({
    kind: z.literal("image"),
    pageNumber: z.literal(1),
  }),
  z.object({ kind: z.literal("document_body") }),
  z.object({
    kind: z.literal("embedded_image"),
    imageId: z.string().min(1),
    sourceSha256: hashSchema,
    parentUnitId: z.string().min(1),
    sourcePart: z.string().min(1),
    imageIndex: z.number().int().positive(),
  }),
  z.object({
    kind: z.literal("document_part"),
    partKind: z.enum(["header", "footer"]),
    sourcePart: z.string().min(1),
  }),
  z.object({
    kind: z.literal("csv_table"),
    tableName: z.string().min(1),
  }),
  z.object({
    kind: z.literal("worksheet"),
    sheetNumber: z.number().int().positive(),
    sheetName: z.string().min(1),
  }),
]);

export const contentFormatSchema = z.enum([
  "plain_text",
  "markdown",
  "html",
  "structured_cells",
]);

export const documentKindSchema = z.enum([
  "pdf", "image", "docx", "xlsx", "csv",
]);

export const documentSourceSchema = z.object({
  fileName: z.string().min(1),
  mimeType: z.string().min(1),
  sizeBytes: z.number().int().positive(),
  sha256: hashSchema,
  storedFile: z.string().min(1),
}).passthrough();

const reviewableDocumentSchema = z.object({
  schemaVersion: z.literal(1),
  documentId: z.string().min(1),
  fileKind: documentKindSchema,
  source: documentSourceSchema,
  policyVersion: z.string().min(1),
  threshold: z.number().gt(0).max(1).nullable(),
  score: scoreSchema,
  reviewStatus: z.enum(["pending_review", "auto_accepted"]),
  coverage: z.record(z.string(), z.boolean()).nullable(),
  units: z.array(z.object({
    unitId: z.string().min(1),
    reference: contentReferenceSchema,
    contentFormat: contentFormatSchema,
    content: z.string(),
    sourceContentHash: hashSchema,
    reviewStatus: z.enum(["pending_review", "auto_accepted"]),
    reviewFile: z.string().min(1).nullable(),
    score: scoreSchema,
    ocrPolicy: ocrPolicySchema.optional(),
    reasons: z.array(z.string()),
    regions: z.array(z.unknown()),
  })).min(1),
});

export const reviewRequestSchema = z.object({
  schemaVersion: z.literal(1),
  documentId: z.string().min(1),
  fileKind: documentKindSchema,
  status: z.enum(["open", "completed"]),
  originalFile: z.string().min(1),
  originalSha256: hashSchema,
  resultFile: z.string().min(1),
  reviewableFile: z.string().min(1),
  reviewableSha256: hashSchema,
  policyVersion: z.string().min(1),
  threshold: z.number().gt(0).max(1).nullable(),
  score: scoreSchema,
  items: z.array(z.object({
    unitId: z.string().min(1),
    reference: contentReferenceSchema,
    extractedFile: z.string().min(1),
    contentFormat: contentFormatSchema,
    sourceContentHash: hashSchema,
    score: scoreSchema,
    ocrPolicy: ocrPolicySchema.optional(),
    reasons: z.array(z.string()),
    regions: z.array(z.unknown()),
  })),
  acceptedFile: z.string().optional(),
  completedAt: z.string().optional(),
});

export function parseReviewableDocument(
  value: unknown,
): ReviewableDocument {
  const document = reviewableDocumentSchema.parse(value);

  const expectedKind = {
    pdf: "pdf_page",
    image: "image",
    docx: "document_body",
    xlsx: "worksheet",
    csv: "csv_table",
  } as const;

  const expectedFormat = {
    pdf: "markdown",
    image: "markdown",
    docx: "html",
    xlsx: "structured_cells",
    csv: "structured_cells",
  } as const;

  const ids = new Set<string>();

  for (const unit of document.units) {
    if (
      ids.has(unit.unitId) ||
      !(
        unit.reference.kind === expectedKind[document.fileKind] ||
        (document.fileKind === "docx" &&
          (unit.reference.kind === "document_part" ||
            unit.reference.kind === "embedded_image"))
      ) ||
      (
        unit.contentFormat !== (
          unit.reference.kind === "embedded_image"
            ? "markdown"
            : expectedFormat[document.fileKind]
        ) &&
        !(
          document.fileKind === "pdf" &&
          unit.contentFormat === "plain_text"
        )
      )
    ) {
      throw new Error("Invalid or duplicate document unit.");
    }

    ids.add(unit.unitId);

    if (contentHash(unit.content) !== unit.sourceContentHash) {
      throw new Error(`Source content changed: ${unit.unitId}`);
    }
  }

  for (const unit of document.units) {
    if (unit.reference.kind !== "embedded_image") continue;

    if (!unit.ocrPolicy) {
      throw new Error("Embedded image is missing its OCR policy.");
    }

    const reference = unit.reference;
    const parent = document.units.find(
      item => item.unitId === reference.parentUnitId,
    )?.reference;

    if (
      !parent ||
      (parent.kind !== "document_body" &&
        parent.kind !== "document_part")
    ) {
      throw new Error("Embedded image has an invalid parent.");
    }

    const expectedPart = parent.kind === "document_body"
      ? "word/document.xml"
      : parent.sourcePart;

    if (reference.sourcePart !== expectedPart) {
      throw new Error("Embedded image source part does not match.");
    }
  }

  const pending = document.units.some(
    unit => unit.reviewStatus === "pending_review",
  );

  if (
    document.reviewStatus !==
    (pending ? "pending_review" : "auto_accepted")
  ) {
    throw new Error("Document review state does not match its units.");
  }

  return document;
}
