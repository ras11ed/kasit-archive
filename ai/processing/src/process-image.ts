import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { prepareTableScan } from "./table-scan.js";
import { detectDocumentType } from "./detect-document-type.js";
import { materializeTables } from "./materialize-tables.js";
import {
  materializeFigureAnnotations,
} from "./figure-annotations.js";
import { assessOcrDocument } from "./assess-ocr-review.js";
import type { ImageOcrProvider } from "./ocr-provider.js";

export interface ImageInput {
  documentId: string;
  fileName: string;
  data: Uint8Array;
}

export interface ImageProcessingOptions {
  limits: {
    maxFileBytes: number;
    maxPixels: number;
  };
  reviewThreshold?: number;
  ocrProvider?: ImageOcrProvider;
}

const supportedImages = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/tiff",
  "image/gif",
]);

export async function processImageDocument(
  input: ImageInput,
  options: ImageProcessingOptions,
) {
  if (!input.documentId.trim() || !input.fileName.trim()) {
    throw new Error("Document ID and file name are required.");
  }

  const threshold = options.reviewThreshold ?? 0.9;
  const { maxFileBytes, maxPixels } = options.limits;

  if (
    !Number.isFinite(threshold) ||
    threshold <= 0 ||
    threshold > 1
  ) {
    throw new Error("Review threshold must be greater than 0 and at most 1.");
  }

  if (!Number.isSafeInteger(maxPixels) || maxPixels <= 0) {
    throw new Error("Pixel limit must be a positive integer.");
  }

  const detected = await detectDocumentType(input.data, maxFileBytes);

  if (detected.kind !== "image") {
    throw new Error("Input must be an image.");
  }

  if (!supportedImages.has(detected.mimeType)) {
    throw new Error("Convert this image format to PNG or JPEG first.");
  }

  const metadata = await sharp(Buffer.from(input.data), {
    limitInputPixels: maxPixels,
    failOn: "error",
  }).metadata();

  if ((metadata.pages ?? 1) !== 1) {
    throw new Error("Multiple image frames or pages are not supported yet.");
  }

  const { width, height } = metadata;

  if (
    width === undefined ||
    height === undefined ||
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width <= 0 ||
    height <= 0
  ) {
    throw new Error("Could not determine valid image dimensions.");
  }

  if (width > Math.floor(maxPixels / height)) {
    throw new Error("Image exceeds the configured pixel limit.");
  }

  const provider = options.ocrProvider;

  if (!provider || !provider.name.trim()) {
    throw new Error("An OCR provider is required for image processing.");
  }

  const source = {
    fileName: input.fileName,
    mimeType: detected.mimeType,
    sizeBytes: input.data.byteLength,
    sha256: createHash("sha256").update(input.data).digest("hex"),
    width,
    height,
    orientation: metadata.orientation ?? 1,
  };

  const scan = await prepareTableScan(input.data).catch(() => undefined);
  const png = scan?.png && scan.png.length <= maxFileBytes ? scan.png : undefined;
  const result = await provider.extractImage(png ? {
    fileName: input.fileName.replace(/\.[^.]+$/, "") + ".png", mimeType: "image/png", data: png,
  } : {
    fileName: input.fileName,
    mimeType: detected.mimeType,
    data: new Uint8Array(input.data),
  });

  if (
    !Array.isArray(result.pages) ||
    result.pages.length !== 1 ||
    (result.model !== null &&
      (typeof result.model !== "string" || !result.model.trim()))
  ) {
    throw new Error("Invalid image OCR response.");
  }

  const ocrPage = result.pages[0];

  if (
    !ocrPage ||
    ocrPage.pageNumber !== 1 ||
    typeof ocrPage.markdown !== "string" ||
    (ocrPage.tables !== undefined && !Array.isArray(ocrPage.tables)) ||
    (ocrPage.blocks !== undefined && !Array.isArray(ocrPage.blocks)) ||
    (ocrPage.figureAnnotations !== undefined &&
      !Array.isArray(ocrPage.figureAnnotations))
  ) {
    throw new Error("Invalid image OCR page.");
  }

  const tables = ocrPage.tables ?? [];
  const figures = materializeFigureAnnotations(
    materializeTables(ocrPage.markdown, tables),
    ocrPage.figureAnnotations ?? [],
  );
  const markdown = figures.markdown;

  const page = {
    documentId: input.documentId,
    pageNumber: 1,
    extractionMethod: "ocr_image" as const,
    contentFormat: "markdown" as const,
    rawMarkdown: ocrPage.markdown,
    markdown,
    provider: provider.name,
    model: result.model,
    tables,
    ...(scan && { tableGrid: scan.grid }),
    blocks: ocrPage.blocks ?? [],
    figureAnnotations: figures.annotations,
    dimensions: ocrPage.dimensions ?? null,
    confidenceScores: ocrPage.confidenceScores ?? null,
    header: ocrPage.header ?? null,
    footer: ocrPage.footer ?? null,
    flags: markdown.trim() ? [] : ["no_text_detected"],
    error: null,
  };

  const review = assessOcrDocument([page], threshold);
  const assessment = review.pages[0];

  if (!assessment) {
    throw new Error("Missing image review assessment.");
  }

  const reviewStatus = review.requiresHumanReview
    ? "pending_review" as const
    : "auto_accepted" as const;

  return {
    schemaVersion: 2,
    documentId: input.documentId,
    source,
    pageCount: 1,
    reviewStatus,
    review,
    pages: [
      {
        ...page,
        reviewStatus,
        reviewAssessment: assessment,
      },
    ],
  };
}
