import { Buffer } from "node:buffer";
import { Mistral } from "@mistralai/mistralai";
import {
  FIGURE_ANNOTATION_FORMAT,
  parseFigureAnnotations,
} from "./figure-annotations.js";
import type {
  ImageOcrInput,
  ImageOcrProvider,
  OcrProvider,
  OcrResult,
} from "./ocr-provider.js";

export interface MistralOcrConfig {
  apiKey: string;
  model: string;
  timeoutMs: number;
}

export type MistralOcrClient = {
  ocr: Pick<Mistral["ocr"], "process">;
};

type PdfOcrInput = Parameters<OcrProvider["extractPdf"]>[0];

type OcrDocument =
  Parameters<Mistral["ocr"]["process"]>[0]["document"];

const imageMimeTypes = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/tiff",
  "image/bmp",
  "image/gif",
]);

function encodeData(data: Uint8Array): string {
  if (
    !(data instanceof Uint8Array) ||
    data.byteLength === 0
  ) {
    throw new Error("OCR input data must not be empty.");
  }

  return Buffer.from(data).toString("base64");
}

export class MistralOcrProvider
  implements OcrProvider, ImageOcrProvider
{
  readonly name = "mistral";

  private readonly client: MistralOcrClient;
  private readonly model: string;

  constructor(
    config: MistralOcrConfig,
    client?: MistralOcrClient,
  ) {
    if (!config.apiKey.trim()) {
      throw new Error("Mistral API key is required.");
    }

    if (!config.model.trim()) {
      throw new Error("Mistral OCR model is required.");
    }

    if (
      !Number.isSafeInteger(config.timeoutMs) ||
      config.timeoutMs <= 0
    ) {
      throw new Error("Mistral timeout must be a positive integer.");
    }

    this.model = config.model.trim();

    this.client =
      client ??
      new Mistral({
        apiKey: config.apiKey.trim(),
        timeoutMs: config.timeoutMs,
        retryConfig: { strategy: "none" },
      });
  }

  async extractPdf(input: PdfOcrInput): Promise<OcrResult> {
    if (!input.fileName.trim()) {
      throw new Error("PDF file name is required.");
    }

    if (input.pageNumbers.length === 0) {
      throw new Error("At least one OCR page is required.");
    }

    const requestedPages = [...input.pageNumbers];

    for (const pageNumber of requestedPages) {
      if (!Number.isSafeInteger(pageNumber) || pageNumber < 1) {
        throw new Error("OCR page numbers must start from 1.");
      }
    }

    if (new Set(requestedPages).size !== requestedPages.length) {
      throw new Error("Duplicate OCR page numbers are not allowed.");
    }

    const base64 = encodeData(input.data);

    return this.recognize(
      {
        type: "document_url",
        documentName: input.fileName,
        documentUrl: `data:application/pdf;base64,${base64}`,
      },
      requestedPages.map((pageNumber) => pageNumber - 1),
    );
  }

  async extractImage(input: ImageOcrInput): Promise<OcrResult> {
    if (!input.fileName.trim()) {
      throw new Error("Image file name is required.");
    }

    if (!imageMimeTypes.has(input.mimeType)) {
      throw new Error("Unsupported OCR image MIME type.");
    }

    const base64 = encodeData(input.data);

    return this.recognize({
      type: "image_url",
      imageUrl: `data:${input.mimeType};base64,${base64}`,
    });
  }

  private async recognize(
    document: OcrDocument,
    pages?: number[],
  ): Promise<OcrResult> {
    const response = await this.client.ocr.process({
      model: this.model,
      document,
      pages,
      tableFormat: "markdown",
      bboxAnnotationFormat: FIGURE_ANNOTATION_FORMAT,
      includeImageBase64: false,
      includeBlocks: true,
      confidenceScoresGranularity: "block",
      extractHeader: false,
      extractFooter: false,
    });

    return {
      model: response.model,
      pages: response.pages.map((page) => ({
        pageNumber: page.index + 1,
        markdown: page.markdown,
        tables: page.tables ?? [],
        blocks: page.blocks ?? [],
        figureAnnotations: parseFigureAnnotations(page.images ?? []),
        dimensions: page.dimensions,
        confidenceScores: page.confidenceScores ?? null,
        header: page.header ?? null,
        footer: page.footer ?? null,
      })),
    };
  }
}
