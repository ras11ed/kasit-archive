import { Buffer } from "node:buffer";
import mammoth from "mammoth";
import { extractDocxParts } from "./extract-docx-parts.js";
import { detectDocumentType } from "./detect-document-type.js";

export interface DocxInput {
  documentId: string;
  fileName: string;
  data: Uint8Array;
}

export interface DocxLimits {
  maxFileBytes: number;
  maxImages: number;
  maxTotalImageBytes: number;
}

export interface DocxImage {
  imageId: string;
  mimeType: string;
  data: Uint8Array;
}

export async function extractDocx(
  input: DocxInput,
  limits: DocxLimits,
) {
  if (!input.documentId.trim() || !input.fileName.trim()) {
    throw new Error("Document ID and file name are required.");
  }

  const limitNames = [
    "maxFileBytes",
    "maxImages",
    "maxTotalImageBytes",
  ] as const;

  for (const name of limitNames) {
    const value = limits[name];

    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new Error(`${name} must be a positive integer.`);
    }
  }

  const detected = await detectDocumentType(
    input.data,
    limits.maxFileBytes,
  );

  if (detected.kind !== "docx") {
    throw new Error("The Word reader requires a DOCX file.");
  }

  const images: DocxImage[] = [];
  let imageCount = 0;
  let totalImageBytes = 0;

  const conversionOptions:
    NonNullable<Parameters<typeof mammoth.convertToHtml>[1]> = {
      externalFileAccess: false,
      includeEmbeddedStyleMap: false,

      convertImage: mammoth.images.imgElement(async (image) => {
        imageCount += 1;

        if (imageCount > limits.maxImages) {
          throw new Error(
            "DOCX exceeds the configured image count limit.",
          );
        }

        const imageId = `docx-image-${imageCount}`;
        const bytes = await image.readAsBuffer();

        totalImageBytes += bytes.byteLength;

        if (totalImageBytes > limits.maxTotalImageBytes) {
          throw new Error(
            "DOCX exceeds the extracted image size limit.",
          );
        }

        images.push({
          imageId,
          mimeType: image.contentType,
          data: new Uint8Array(bytes),
        });

        return { src: `archive-image:${imageId}` };
      }),
  };

  const result = await mammoth.convertToHtml(
    { buffer: Buffer.from(input.data) },
    conversionOptions,
  );

  const parts = await extractDocxParts(
    input.data,
    conversionOptions,
  );

  const errors = result.messages.filter(
    (message) => message.type === "error",
  );

  if (errors.length > 0) {
    throw new Error(
      "DOCX extraction failed: " +
        errors.map((message) => message.message).join("; "),
    );
  }

  if (
    !result.value.trim() &&
    !parts.some(part => part.html.trim()) &&
    images.length === 0
  ) {
    throw new Error("No content was extracted from the DOCX.");
  }

  return {
    documentId: input.documentId,
    fileName: input.fileName,
    extractionMethod: "native_docx" as const,
    extractorVersion: "docx-parts-v2",
    contentFormat: "html" as const,
    html: result.value,
    parts,
    images,
    coverage: {
      body: true,
      headers: true,
      footers: true,
    },
    requiresImageAssessment: images.length > 0,
    warnings: [
      ...result.messages.map(message => ({
        type: message.type,
        message: message.message,
      })),
      ...parts.flatMap(part => part.warnings.map(message => ({
        type: message.type,
        message: part.sourcePart + ": " + message.message,
      }))),
    ],
    reviewStatus: "pending_review" as const,
  };
}
