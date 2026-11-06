import { createHash } from "node:crypto";
import { detectDocumentType } from "./detect-document-type.js";
import { processPdfDocument } from "./process-document.js";
import { processImageDocument } from "./process-image.js";
import { extractDocx, type DocxLimits } from "./extract-docx.js";
import { extractXlsx, type XlsxLimits } from "./extract-xlsx.js";
import { extractCsv } from "./extract-csv.js";
import { processDocxImages } from "./process-docx-images.js";
import type {
  OcrProvider,
  ImageOcrProvider,
} from "./ocr-provider.js";

export interface FileInput {
  documentId: string;
  fileName: string;
  data: Uint8Array;
}

export interface ProcessingAsset {
  assetId: string;
  mimeType: string;
  data: Uint8Array;
}

export interface FileProcessingOptions {
  limits: {
    maxFileBytes: number;
    maxPages: number;
    maxImagePixels: number;
    docx: Omit<DocxLimits, "maxFileBytes">;
    xlsx: Omit<XlsxLimits, "maxFileBytes">;
  };
  reviewThreshold?: number;
  csvDelimiter?: string;
  ocrMode?: "missing_text" | "all_pages";
  ocrProvider?: OcrProvider & ImageOcrProvider;
}

function fingerprint(data: Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

function nativeReview(reasons: string[]) {
  return {
    policyVersion: "native-unscored-v1",
    score: null,
    threshold: null,
    decision: "needs_review" as const,
    requiresHumanReview: true as const,
    reasons,
  };
}

export async function processFile(
  input: FileInput,
  options: FileProcessingOptions,
) {
  if (!input.documentId.trim() || !input.fileName.trim()) {
    throw new Error("Document ID and file name are required.");
  }

  const threshold = options.reviewThreshold ?? 0.9;

  if (
    !Number.isFinite(threshold) ||
    threshold <= 0 ||
    threshold > 1
  ) {
    throw new Error("Review threshold must be greater than 0 and at most 1.");
  }

  const detected = await detectDocumentType(
    input.data,
    options.limits.maxFileBytes,
    input.fileName,
  );

  const normalizedInput = {
    ...input,
    documentId: input.documentId.trim(),
  };

  const source = {
    fileName: input.fileName,
    mimeType: detected.mimeType,
    sizeBytes: input.data.byteLength,
    sha256: fingerprint(input.data),
  };

  switch (detected.kind) {
    case "pdf": {
      const document = await processPdfDocument(
        normalizedInput,
        {
          limits: {
            maxFileBytes: options.limits.maxFileBytes,
            maxPages: options.limits.maxPages,
          },
          ocrMode: options.ocrMode ?? "missing_text",
          ocrProvider: options.ocrProvider,
          reviewThreshold: threshold,
        },
      );

      return {
        kind: "pdf" as const,
        extension: detected.extension,
        document,
        assets: [] as ProcessingAsset[],
      };
    }

    case "image": {
      const document = await processImageDocument(
        normalizedInput,
        {
          limits: {
            maxFileBytes: options.limits.maxFileBytes,
            maxPixels: options.limits.maxImagePixels,
          },
          ocrProvider: options.ocrProvider,
          reviewThreshold: threshold,
        },
      );

      return {
        kind: "image" as const,
        extension: detected.extension,
        document,
        assets: [] as ProcessingAsset[],
      };
    }

    case "docx": {
      const extracted = await extractDocx(normalizedInput, {
        ...options.limits.docx,
        maxFileBytes: options.limits.maxFileBytes,
      });

      const imageOcr = await processDocxImages(extracted, {
        limits: {
          maxFileBytes: options.limits.maxFileBytes,
          maxPixels: options.limits.maxImagePixels,
        },
        reviewThreshold: threshold,
        ocrProvider: options.ocrProvider,
      });

      const { images, ...content } = extracted;

      const assets: ProcessingAsset[] = images.map(image => ({
        assetId: image.imageId,
        mimeType: image.mimeType,
        data: image.data,
      }));

      const reasons = [
        "native_content_has_no_ocr_confidence",
      ];

      return {
        kind: "docx" as const,
        extension: detected.extension,
        document: {
          schemaVersion: 1,
          documentId: normalizedInput.documentId,
          source,
          reviewStatus: "pending_review" as const,
          review: nativeReview(reasons),
          content: {
            ...content,
            imageOcr,
            imageOcrThreshold: threshold,
            requiresImageAssessment: false,
            coverage: {
              ...content.coverage,
              embeddedImageOcr: true,
            },
            images: images.map(image => ({
              imageId: image.imageId,
              mimeType: image.mimeType,
              sizeBytes: image.data.byteLength,
              sha256: fingerprint(image.data),
            })),
          },
        },
        assets,
      };
    }

    case "xlsx": {
      const content = await extractXlsx(normalizedInput, {
        ...options.limits.xlsx,
        maxFileBytes: options.limits.maxFileBytes,
      });

      return {
        kind: "xlsx" as const,
        extension: detected.extension,
        document: {
          schemaVersion: 1,
          documentId: normalizedInput.documentId,
          source,
          reviewStatus: "pending_review" as const,
          review: nativeReview([
            "native_content_has_no_ocr_confidence",
            ...content.flags,
          ]),
          content,
        },
        assets: [] as ProcessingAsset[],
      };
    }

    case "csv": {
      const content = await extractCsv(
        normalizedInput,
        {
          maxFileBytes: options.limits.maxFileBytes,
          maxRows: options.limits.xlsx.maxRowsPerSheet,
          maxColumns: options.limits.xlsx.maxColumnsPerSheet,
          maxCells: options.limits.xlsx.maxCells,
        },
        { delimiter: options.csvDelimiter ?? "," },
      );

      return {
        kind: "csv" as const,
        extension: detected.extension,
        document: {
          schemaVersion: 1,
          documentId: normalizedInput.documentId,
          source,
          reviewStatus: "pending_review" as const,
          review: nativeReview(["native_content_has_no_ocr_confidence"]),
          content,
        },
        assets: [] as ProcessingAsset[],
      };
    }

    default:
      throw new Error("Unsupported document kind.");
  }
}
