import { createHash } from "node:crypto";
import { extractPdf } from "./extract-pdf.js";

export interface PdfInput {
  documentId: string;
  fileName: string;
  data: Uint8Array;
}

export interface PdfLimits {
  maxFileBytes: number;
  maxPages: number;
}

export async function inspectPdf(
  input: PdfInput,
  limits: PdfLimits
) {
  if (
    typeof input.documentId !== "string" ||
    !input.documentId.trim()
  ) {
    throw new Error("A document ID is required.");
  }

  if (
    typeof input.fileName !== "string" ||
    !input.fileName.trim()
  ) {
    throw new Error("A file name is required.");
  }

  if (
    !Number.isSafeInteger(limits.maxFileBytes) ||
    limits.maxFileBytes <= 0 ||
    !Number.isSafeInteger(limits.maxPages) ||
    limits.maxPages <= 0
  ) {
    throw new Error("File and page limits must be positive integers.");
  }

  if (!(input.data instanceof Uint8Array) || input.data.length === 0) {
    throw new Error("The file is empty or its data is invalid.");
  }

  if (input.data.byteLength > limits.maxFileBytes) {
    throw new Error("The file exceeds the configured size limit.");
  }

  const header = Buffer.from(
    input.data.subarray(0, 1024)
  ).toString("latin1");

  if (!header.includes("%PDF-")) {
    throw new Error("The file does not contain a PDF header.");
  }

  const fileHash = createHash("sha256")
    .update(input.data)
    .digest("hex");

  // PDF.js may take ownership of its input buffer.
  // A copy keeps the original bytes available for OCR.
  const extracted = await extractPdf(
    new Uint8Array(input.data),
    input.documentId
  );

  if (extracted.pageCount < 1) {
    throw new Error("The PDF contains no pages.");
  }

  if (extracted.pageCount > limits.maxPages) {
    throw new Error("The PDF exceeds the configured page limit.");
  }

  const ocrRequiredPages = extracted.pages
    .filter(
      (page) => !page.text.trim() || page.error !== null
    )
    .map((page) => page.pageNumber);

  return {
    schemaVersion: 1,
    documentId: input.documentId,
    source: {
      fileName: input.fileName,
      mimeType: "application/pdf",
      sizeBytes: input.data.byteLength,
      sha256: fileHash,
    },
    parser: extracted.parser,
    pageCount: extracted.pageCount,
    pages: extracted.pages,
    ocrRequiredPages,
  };
}