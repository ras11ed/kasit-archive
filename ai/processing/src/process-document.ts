import {
  inspectPdf,
  type PdfInput,
  type PdfLimits,
} from "./inspect-pdf.js";
import { prepareTableScan, type TableGrid } from "./table-scan.js";
import type { ImageOcrProvider, OcrPage, OcrProvider } from "./ocr-provider.js";
import { materializeTables } from "./materialize-tables.js";
import {
  materializeFigureAnnotations,
} from "./figure-annotations.js";
import { assessOcrDocument } from "./assess-ocr-review.js";
import {
  openPdf,
  buildNativeTableDraft,
  findPdfTableRanges,
  groupPdfTextRows,
} from "./extract-pdf.js";
import {
  inspectOcrTableStructure,
  matchNativeTable,
  compareOcrTableWithNative,
} from "./analytics-facts.js";

export type PdfOcrMode = "native_only" | "missing_text" | "all_pages";

export interface ProcessingOptions {
  limits: PdfLimits;
  ocrMode: PdfOcrMode;
  ocrProvider?: OcrProvider & Partial<ImageOcrProvider>;
  reviewThreshold?: number;
}

type NativeDraft = ReturnType<typeof buildNativeTableDraft>;

function compareNativeTableColumns(previous: NativeDraft, current: NativeDraft) {
  const layout = (table: NativeDraft) => [
    ...table.columns.map(({ header, parent }) => ({
      label: [parent?.text, header.text].filter(Boolean).join(" / ")
        .normalize("NFKC").replace(/\s+/gu, " ").trim(),
      x: header.x,
      end: header.x + header.width,
    })),
    ...table.extraColumns.map(band => ({ ...band, label: "" })),
  ].sort((a, b) => a.x - b.x);

  type Column = ReturnType<typeof layout>[number];
  const before = layout(previous);
  const after = layout(current);
  const center = (c: Column) => (c.x + c.end) / 2;

  const shifts = before.flatMap(column => {
    if (!column.label || before.filter(c => c.label === column.label).length !== 1) {
      return [];
    }
    const peers = after.filter(c => c.label === column.label);
    return peers.length === 1 ? [center(peers[0]) - center(column)] : [];
  });

  const shift = shifts.length >= 2 && Math.max(...shifts) - Math.min(...shifts) <= 2
    ? shifts.reduce((sum, value) => sum + value, 0) / shifts.length
    : 0;

  const matches = (a: Column, b: Column, offset: number) =>
    a.label === b.label && a.x + offset < b.end && b.x < a.end + offset;

  const unmatched = (from: Column[], to: Column[], offset: number) =>
    from.flatMap((column, index) => {
      const peers = to.filter(other => matches(column, other, offset));
      if (peers.length === 1 &&
          from.filter(other => matches(other, peers[0], offset)).length === 1) {
        return [];
      }
      return [{ column: index + 1, label: column.label, x: column.x }];
    });

  return {
    previousUnmatched: unmatched(before, after, shift),
    currentUnmatched: unmatched(after, before, -shift),
  };
}

async function* scanPdfTables(data: Uint8Array, pages: number[]) {
  const task = openPdf(new Uint8Array(data));
  try {
    const pdf = await task.promise.catch(() => null);
    if (!pdf) return;
    for (const pageNumber of pages) {
      // Local rendering errors leave the page in the original PDF batch.
      const page = await pdf.getPage(pageNumber).catch(() => null);
      if (!page) continue;
      const scan = await prepareTableScan(page).catch(() => undefined);
      page.cleanup();
      if (scan) yield { pageNumber, ...scan };
    }
  } finally {
    await task.destroy();
  }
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
    options.ocrMode !== "native_only" &&
    options.ocrMode !== "missing_text" &&
    options.ocrMode !== "all_pages"
  ) {
    throw new Error("Invalid OCR mode.");
  }

  const inspected = await inspectPdf(input, options.limits);

  const requestedPages =
    options.ocrMode === "native_only"
      ? []
      : options.ocrMode === "all_pages"
        ? inspected.pages.map(page => page.pageNumber)
        : inspected.ocrRequiredPages;

  const ocrPages = new Map<number, OcrPage & { model: string | null }>();
  const grids = new Map<number, TableGrid>();
  let ocrProviderName: string | null = null;

  if (requestedPages.length > 0) {
    const provider = options.ocrProvider;

    if (!provider) {
      throw new Error(
        `An OCR provider is required for pages: ${requestedPages.join(", ")}`,
      );
    }

    // Only enhanced scans leave the original PDF batch. Never retry a provider call.
    const remaining = new Set(requestedPages);
    const enhanced: (OcrPage & { model: string | null })[] = [];
    if (provider.extractImage) {
      for await (const { pageNumber, grid, png } of scanPdfTables(input.data, requestedPages)) {
        grids.set(pageNumber, grid);
        if (!png || png.length > options.limits.maxFileBytes) continue;
        const image = await provider.extractImage({
          fileName: `${input.fileName}-${pageNumber}.png`, mimeType: "image/png", data: png,
        });
        if (!Array.isArray(image.pages) || image.pages.length !== 1 ||
            image.pages[0]?.pageNumber !== 1 ||
            (image.model !== null && typeof image.model !== "string")) {
          throw new Error("Invalid image OCR response.");
        }
        enhanced.push({ ...image.pages[0], pageNumber, model: image.model });
        remaining.delete(pageNumber);
      }
    }

    const result = remaining.size ? await provider.extractPdf({
      fileName: input.fileName,
      data: new Uint8Array(input.data),
      pageNumbers: [...remaining],
    }) : { pages: [], model: null };

    if (
      !Array.isArray(result.pages) ||
      (result.model !== null && typeof result.model !== "string")
    ) {
      throw new Error("The OCR provider returned an invalid result.");
    }

    const expectedPages = new Set(requestedPages);

    const original = result.pages.map(page => ({ ...page, model: result.model }));
    for (const page of [...original, ...enhanced]) {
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

    // Never discard the native layer when the OCR response is blank.
    const fallback = !!ocrPage && !figures.markdown.trim() && !!nativePage.text.trim();
    const content = fallback ? nativePage.text : figures.markdown;
    const nativeTextRows = groupPdfTextRows(nativePage.positionedText);
    const nativeTableRanges = findPdfTableRanges(nativeTextRows);
    const candidates = nativeTableRanges.map((range, index) => ({
      tableId: `page-${nativePage.pageNumber}:table-${index + 1}`,
      rows: nativeTextRows.slice(range.headerRow - 1, range.lastRow),
    }));
    const tableValidation = (ocrPage?.tables ?? []).flatMap(value => {
      if (typeof value !== "object" || value === null) return [];
      const table = value as Record<string, unknown>;
      if (typeof table.id !== "string" || typeof table.content !== "string" || table.format !== "html") return [];
      const nativeTableId = matchNativeTable(table.content, candidates);
      const candidate = candidates.find(item => item.tableId === nativeTableId);
      const inspection = candidate
        ? compareOcrTableWithNative(table.content, nativePage.pageNumber, table.id, candidate.rows)
        : inspectOcrTableStructure(table.content, nativePage.pageNumber, table.id);
      if (!candidate) inspection.issues.push({ code: "missing_source_context", pageNumber: nativePage.pageNumber, tableId: table.id, row: null, column: null });
      return [{
        tableId: table.id,
        nativeTableId,
        ...inspection,
      }];
    });
    for (const validation of tableValidation) {
      if (validation.nativeTableId && tableValidation.filter(item => item.nativeTableId === validation.nativeTableId).length > 1) {
        validation.status = "unverified";
        validation.issues.push({ code: "ambiguous_table_match", pageNumber: nativePage.pageNumber, tableId: validation.tableId, row: null, column: null });
      }
    }
    return {
      documentId: input.documentId,
      pageNumber: nativePage.pageNumber,
      extractionMethod: ocrPage && !fallback ? "ocr" : "native_pdf",
      contentFormat: ocrPage && !fallback ? "markdown" : "plain_text",
      markdown: content,
      tableValidation,
      ...(grids.has(nativePage.pageNumber) && { tableGrid: grids.get(nativePage.pageNumber) }),
      ...(nativeTextRows.length > 0 && {
        nativeTextRows,
        nativeTableRanges,
        nativeTableDrafts: nativeTableRanges.map((range, index) => ({
          tableId: `page-${nativePage.pageNumber}:table-${index + 1}`,
          reviewStatus: "pending_review" as const,
          ...buildNativeTableDraft(nativeTextRows, range, nativeTableRanges[index - 1]?.lastRow),
        })),
      }),
      rawMarkdown: ocrPage?.markdown ?? null,
      figureAnnotations: figures.annotations,
      provider: ocrPage ? ocrProviderName : inspected.parser.name,
      model: ocrPage?.model ?? null,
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
      nativeTextStatus: nativePage.error !== null
        ? "failed" as const
        : nativePage.text.trim()
          ? "available" as const
          : "empty" as const,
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
    tableLayoutComparisons: assessedPages.flatMap((page, index) => {
      const previous = assessedPages[index - 1];
      if (page.extractionMethod !== "native_pdf" ||
          previous?.extractionMethod !== "native_pdf") return [];

      const before = previous.nativeTableDrafts?.at(-1);
      const after = page.nativeTableDrafts?.[0];
      if (!before || !after) return [];

      return [{
        previousTableId: before.tableId,
        currentTableId: after.tableId,
        ...compareNativeTableColumns(before, after),
      }];
    }),
    pages: assessedPages,
  };
}
