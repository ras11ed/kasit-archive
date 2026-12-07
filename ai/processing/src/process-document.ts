import {
  inspectPdf,
  type PdfInput,
  type PdfLimits,
} from "./inspect-pdf.js";
import type { OcrPage, OcrProvider } from "./ocr-provider.js";
import { materializeTables } from "./materialize-tables.js";
import {
  materializeFigureAnnotations,
} from "./figure-annotations.js";
import { assessOcrDocument } from "./assess-ocr-review.js";

export interface ProcessingOptions {
  limits: PdfLimits;
  ocrMode: "missing_text" | "all_pages";
  ocrProvider?: OcrProvider;
  reviewThreshold?: number;
}

export async function processPdfDocument(
  input: PdfInput,
  options: ProcessingOptions,
) {
  const threshold = options.reviewThreshold ?? 0.9;

  if (
    !Number.isFinite(threshold) ||
    threshold <= 0 ||
    threshold > 1
  ) {
    throw new Error("Review threshold must be greater than 0 and at most 1.");
  }

  if (
    options.ocrMode !== "missing_text" &&
    options.ocrMode !== "all_pages"
  ) {
    throw new Error("Invalid OCR mode.");
  }

  const inspected = await inspectPdf(input, options.limits);

  const requestedPages =
    options.ocrMode === "all_pages"
      ? inspected.pages.map(page => page.pageNumber)
      : inspected.ocrRequiredPages;

  const ocrPages = new Map<number, OcrPage>();
  let ocrModel: string | null = null;
  let ocrProviderName: string | null = null;

  if (requestedPages.length > 0) {
    const provider = options.ocrProvider;

    if (!provider) {
      throw new Error(
        `An OCR provider is required for pages: ${requestedPages.join(", ")}`,
      );
    }

    const result = await provider.extractPdf({
      fileName: input.fileName,
      data: new Uint8Array(input.data),
      pageNumbers: requestedPages,
    });

    if (
      !Array.isArray(result.pages) ||
      (result.model !== null && typeof result.model !== "string")
    ) {
      throw new Error("The OCR provider returned an invalid result.");
    }

    const expectedPages = new Set(requestedPages);

    for (const page of result.pages) {
      if (
        !Number.isInteger(page.pageNumber) ||
        !expectedPages.has(page.pageNumber) ||
        ocrPages.has(page.pageNumber) ||
        typeof page.markdown !== "string" ||
        (page.tables !== undefined && !Array.isArray(page.tables)) ||
        (page.blocks !== undefined && !Array.isArray(page.blocks)) ||
        (page.figureAnnotations !== undefined &&
          !Array.isArray(page.figureAnnotations))
      ) {
        throw new Error("The OCR provider returned invalid or duplicate pages.");
      }

      ocrPages.set(page.pageNumber, page);
    }

    if (ocrPages.size !== expectedPages.size) {
      throw new Error("The OCR provider did not return all requested pages.");
    }

    ocrModel = result.model;
    ocrProviderName = provider.name;
  }

  const pages = inspected.pages.map(nativePage => {
    const ocrPage = ocrPages.get(nativePage.pageNumber);

    const figures = ocrPage
      ? materializeFigureAnnotations(
          materializeTables(
            ocrPage.markdown,
            ocrPage.tables ?? [],
          ),
          ocrPage.figureAnnotations ?? [],
        )
      : { markdown: nativePage.text, annotations: [] };

    const content = figures.markdown;

    return {
      documentId: input.documentId,
      pageNumber: nativePage.pageNumber,
      extractionMethod: ocrPage ? "ocr" : "native_pdf",
      contentFormat: ocrPage ? "markdown" : "plain_text",
      markdown: content,
      rawMarkdown: ocrPage?.markdown ?? null,
      figureAnnotations: figures.annotations,
      provider: ocrPage ? ocrProviderName : inspected.parser.name,
      model: ocrPage ? ocrModel : null,
      tables: ocrPage?.tables ?? [],
      blocks: ocrPage?.blocks ?? [],
      dimensions: ocrPage?.dimensions ?? null,
      confidenceScores: ocrPage?.confidenceScores ?? null,
      header: ocrPage?.header ?? null,
      footer: ocrPage?.footer ?? null,
      flags: ocrPage
        ? content.trim() ? [] : ["no_text_detected"]
        : [...nativePage.flags],
      error: ocrPage ? null : nativePage.error,
      nativeDiagnostics: {
        flags: [...nativePage.flags],
        error: nativePage.error,
      },
    };
  });

  const review = assessOcrDocument(pages, threshold);

  const reviewByPage = new Map(
    review.pages.map(page => [page.pageNumber, page]),
  );

  const assessedPages = pages.map(page => {
    const assessment = reviewByPage.get(page.pageNumber);

    if (!assessment) {
      throw new Error("Missing page review assessment.");
    }

    return {
      ...page,
      reviewStatus: assessment.requiresHumanReview
        ? "pending_review" as const
        : "auto_accepted" as const,
      reviewAssessment: assessment,
    };
  });

  return {
    schemaVersion: 2,
    documentId: input.documentId,
    source: inspected.source,
    nativeParser: inspected.parser,
    pageCount: inspected.pageCount,
    ocrMode: options.ocrMode,
    ocrPageNumbers: requestedPages,
    reviewStatus: review.requiresHumanReview
      ? "pending_review" as const
      : "auto_accepted" as const,
    review,
    pages: assessedPages,
  };
}
