import type { FigureAnnotation } from "./figure-annotations.js";

export interface OcrPage {
  pageNumber: number;
  markdown: string;
  tables?: unknown[];
  blocks?: unknown[];
  figureAnnotations?: FigureAnnotation[];
  dimensions?: unknown;
  confidenceScores?: unknown;
  header?: string | null;
  footer?: string | null;
}

export interface OcrResult {
  model: string | null;
  pages: OcrPage[];
}

export interface OcrProvider {
  readonly name: string;

  extractPdf(input: {
    fileName: string;
    data: Uint8Array;
    pageNumbers: readonly number[];
  }): Promise<OcrResult>;
}

export interface ImageOcrInput {
  fileName: string;
  data: Uint8Array;
  mimeType: string;
}

export interface ImageOcrProvider {
  readonly name: string;

  extractImage(input: ImageOcrInput): Promise<OcrResult>;
}
