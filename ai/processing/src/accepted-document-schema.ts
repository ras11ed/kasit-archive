import { z } from "zod";
import type { AcceptedDocument } from "./accept-document.js";
import { approvalSchema } from "./approval-schema.js";
import {
  contentFormatSchema,
  contentReferenceSchema,
  documentKindSchema,
  documentSourceSchema,
  hashSchema,
  scoreSchema,
} from "./document-schemas.js";

const acceptedSchema = z.object({
  schemaVersion: z.literal(1),
  documentId: z.string().trim().min(1),
  fileKind: documentKindSchema,
  source: documentSourceSchema,
  coverage: z.record(z.string(), z.boolean()).nullable(),
  status: z.literal("accepted"),
  acceptedAt: z.string().refine(
    value => Number.isFinite(Date.parse(value)),
  ),
  units: z.array(z.object({
    unitId: z.string().trim().min(1),
    reference: contentReferenceSchema,
    contentFormat: contentFormatSchema,
    content: z.string(),
    sourceContentHash: hashSchema,
    acceptedContentHash: hashSchema,
    sourceScore: scoreSchema,
    approval: approvalSchema,
  })).min(1),
  reviewableFile: z.string().min(1),
  reviewableSha256: hashSchema,
  reviewRequestFile: z.string().min(1).nullable(),
});

export function parseAcceptedDocument(value: unknown) {
  const document = acceptedSchema.parse(value);

  const kinds = {
    pdf: "pdf_page",
    image: "image",
    docx: "document_body",
    xlsx: "worksheet",
    csv: "csv_table",
  } as const;

  const formats = {
    pdf: "markdown",
    image: "markdown",
    docx: "html",
    xlsx: "structured_cells",
    csv: "structured_cells",
  } as const;

  const ids = new Set<string>();
  const references = new Set<string>();

  for (const unit of document.units) {
    const reference = JSON.stringify(unit.reference);

    if (
      ids.has(unit.unitId) ||
      references.has(reference) ||
      !(
        unit.reference.kind === kinds[document.fileKind] ||
        (document.fileKind === "docx" &&
          (unit.reference.kind === "document_part" ||
            unit.reference.kind === "embedded_image"))
      ) ||
      (
        unit.contentFormat !== (
          unit.reference.kind === "embedded_image"
            ? "markdown"
            : formats[document.fileKind]
        ) &&
        !(
          document.fileKind === "pdf" &&
          unit.contentFormat === "plain_text"
        )
      )
    ) {
      throw new Error("Invalid or duplicate accepted source reference.");
    }

    ids.add(unit.unitId);
    references.add(reference);
  }

  const typed: AcceptedDocument = document;

  return {
    ...typed,
    reviewableFile: document.reviewableFile,
    reviewableSha256: document.reviewableSha256,
    reviewRequestFile: document.reviewRequestFile,
  };
}
