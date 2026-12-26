import { createHash } from "node:crypto";
import type { processFile } from "./process-file.js";

type ProcessedFile = Awaited<ReturnType<typeof processFile>>;

export type ContentReference =
  | { kind: "pdf_page"; pageNumber: number }
  | { kind: "image"; pageNumber: 1 }
  | { kind: "document_body" }
  | {
      kind: "embedded_image";
      imageId: string;
      sourceSha256: string;
      parentUnitId: string;
      sourcePart: string;
      imageIndex: number;
    }
  | {
      kind: "document_part";
      partKind: "header" | "footer";
      sourcePart: string;
    }
  | { kind: "worksheet"; sheetNumber: number; sheetName: string }
  | { kind: "csv_table"; tableName: string };

export interface ReviewableUnit {
  unitId: string;
  reference: ContentReference;
  contentFormat:
    | "plain_text"
    | "markdown"
    | "html"
    | "structured_cells";
  content: string;
  sourceContentHash: string;
  reviewStatus: "pending_review" | "auto_accepted";
  reviewFile: string | null;
  score: number | null;
  reasons: string[];
  regions: unknown[];
  ocrPolicy?: {
    policyVersion:
      | "ocr-block-min-average-v1"
      | "ocr-block-min-average-v2"
      | "ocr-human-review-v3";
    threshold: number;
  };
}

export interface ReviewableDocument {
  schemaVersion: 1;
  documentId: string;
  fileKind: ProcessedFile["kind"];
  source: {
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    sha256: string;
    storedFile: string;
  };
  policyVersion: string;
  threshold: number | null;
  score: number | null;
  reviewStatus: "pending_review" | "auto_accepted";
  coverage: Record<string, boolean> | null;
  units: ReviewableUnit[];
}

export function contentHash(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

function createUnit(
  input: Omit<ReviewableUnit, "sourceContentHash">,
): ReviewableUnit {
  return {
    ...input,
    sourceContentHash: contentHash(input.content),
  };
}
type PdfPage = Extract<ProcessedFile, { kind: "pdf" }>["document"]["pages"][number];

function renderNativeReviewTables(
  rows: NonNullable<PdfPage["nativeTextRows"]>,
  tables: NonNullable<PdfPage["nativeTableDrafts"]>,
): {
  content: string;
  reviewNotes: Array<Record<string, unknown>>;
} {
  const escape = (s: string) => s.replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;").replaceAll(">", "&gt;").replace(/[\r\n]+/g, " ");

  const rowHtml = (tag: "th" | "td", cells: string[]) =>
    "<tr>" + cells.map(s => `<${tag}>${escape(s)}</${tag}>`).join("") + "</tr>";

  const cellText = (items: { text: string }[]) => items.map(i => i.text).join(" | ");
  const paragraphs = (from: number, to: number) => rows.slice(from, to)
    .map(row => `<p>${escape(row.items.map(i => i.text).join(" "))}</p>`);

  const output: string[] = [];
  const reviewNotes: Array<Record<string, unknown>> = [];
  let next = 0;

  for (const table of tables) {
    output.push(...paragraphs(next, table.headerRow - 1));

    const bands = table.extraColumns ?? [];
    const positions = [...table.columns.map(c => c.header.x), ...bands.map(b => b.x)];
    const order = positions.map((x, index) => ({ x, index })).sort((a, b) => a.x - b.x);
    const inPageOrder = (cells: string[]) => order.map(c => cells[c.index]);

    const headers = table.columns.map(c => c.header.text);

    table.columns.forEach((column, index) => {
      if (!column.parent) return;

      reviewNotes.push({
        kind: "table_header_relationship",
        tableId: table.tableId,
        rowNumber: 1,
        columnNumber: order.findIndex(item => item.index === index) + 1,
        currentValue: column.header.text,
        proposedValue: null,
        candidateParentText: column.parent.text,
        requiresHumanReview: true,
      });
    });
    const head = rowHtml("th", inPageOrder([...headers, ...bands.map(() => "")]));
    const notes: string[] = [];

    const body = table.rows.map((row, index) => {
      const slots = bands.map((): typeof row.labels => []);
      const loose: typeof row.labels = [];

      for (const piece of [...row.labels, ...row.unresolved]) {
        // Section headings can extend beyond a column of shorter row labels.
        const matches = bands.filter(b => row.headingY === row.y
          ? piece.x < b.end && piece.x + piece.width > b.x
          : piece.x >= b.x && piece.x + piece.width <= b.end);
        if (matches.length === 1) slots[bands.indexOf(matches[0])].push(piece);
        else loose.push(piece);
      }

      const extraCells = slots.map(parts => {
        if (parts.length <= 1) return parts[0]?.text ?? "";
        loose.push(...parts);
        return "";
      });

      if (row.inheritedLabel) {
        reviewNotes.push({
          kind: "table_cell_suggestion",
          tableId: table.tableId,
          rowNumber: index + 2,
          // The existing extraction does not establish a reliable target column.
          columnNumber: null,
          currentValue: null,
          proposedValue: row.inheritedLabel.text,
          requiresHumanReview: true,
        });
      }

      if (loose.length > 0) {
        const sourceText = cellText(loose);

        reviewNotes.push({
          kind: "unplaced_table_source_text",
          tableId: table.tableId,
          rowNumber: index + 2,
          columnNumber: null,
          sourceText,
          requiresHumanReview: true,
        });

        // Preserve actual source text without adding generated review instructions.
        notes.push(`<p>${escape(sourceText)}</p>`);
      }
      return rowHtml("td", inPageOrder([...row.values.map(cellText), ...extraCells]));
    });

    output.push(`<table dir="ltr">${head}${body.join("")}</table>`, ...notes);
    next = table.lastRow;
  }

  return {
    content: output.concat(paragraphs(next, rows.length)).join("\n\n"),
    reviewNotes,
  };
}

export function createReviewableDocument(
  result: ProcessedFile,
  originalFile: string,
): ReviewableDocument {
  const units: ReviewableUnit[] = [];
  let coverage: Record<string, boolean> | null = null;

  if (result.kind === "pdf" || result.kind === "image") {
    for (const page of result.document.pages) {
      const tableReview =
        "nativeTableDrafts" in page &&
        page.extractionMethod === "native_pdf" &&
        page.nativeTableDrafts?.length &&
        page.nativeTextRows
          ? renderNativeReviewTables(page.nativeTextRows, page.nativeTableDrafts)
          : null;
      units.push(createUnit({
        unitId: `page-${page.pageNumber}`,
        reference: result.kind === "pdf"
          ? { kind: "pdf_page", pageNumber: page.pageNumber }
          : { kind: "image", pageNumber: 1 },
        contentFormat:
          tableReview !== null || page.contentFormat !== "plain_text"
            ? "markdown"
            : "plain_text",
        content: tableReview?.content ?? page.markdown,

        reviewStatus: page.reviewStatus,
        reviewFile: page.reviewStatus === "pending_review"
          ? `page-${page.pageNumber}-review.md`
          : null,
        score: page.reviewAssessment.score,
        reasons: [...page.reviewAssessment.reasons],
        regions: [
          ...page.reviewAssessment.regions.filter(region => region.requiresHumanReview),
          ...page.reviewAssessment.tableValidation.filter(table => table.status !== "verified"),
          ...(tableReview?.reviewNotes ?? []).map(note => ({
            ...note,
            reference: { kind: "pdf_page", pageNumber: page.pageNumber },
          })),
        ],
      }));
    }
  } else if (result.kind === "docx") {
    coverage = { ...result.document.content.coverage };

    const content = result.document.content;

    if (content.html.trim()) {
      units.push(createUnit({
        unitId: "document-body",
        reference: { kind: "document_body" },
        contentFormat: "html",
        content: content.html,
        reviewStatus: "pending_review",
        reviewFile: "body-review.html.txt",
        score: null,
        reasons: [...result.document.review.reasons],
        regions: [],
      }));
    }

    for (const part of content.parts) {
      if (!part.html.trim()) continue;

      units.push(createUnit({
        unitId: part.partId,
        reference: {
          kind: "document_part",
          partKind: part.kind,
          sourcePart: part.sourcePart,
        },
        contentFormat: "html",
        content: part.html,
        reviewStatus: "pending_review",
        reviewFile: part.partId + "-review.html.txt",
        score: null,
        reasons: [...result.document.review.reasons],
        regions: [],
      }));
    }
    for (const image of content.imageOcr) {
      const assessment = image.ocr.reviewAssessment;
      const pending = image.ocr.reviewStatus === "pending_review";

      units.push(createUnit({
        unitId: image.unitId,
        reference: {
          kind: "embedded_image",
          imageId: image.imageId,
          sourceSha256: image.sourceSha256,
          ...image.location,
        },
        contentFormat: "markdown",
        content: image.ocr.markdown,
        reviewStatus: image.ocr.reviewStatus,
        reviewFile: pending
          ? image.unitId + "-review.md"
          : null,
        score: assessment.score,
        reasons: [...assessment.reasons],
        regions: [
          ...assessment.regions.filter(region => region.requiresHumanReview),
          ...assessment.tableValidation.filter(table => table.status !== "verified"),
        ],
        ocrPolicy: {
          policyVersion: image.policyVersion,
          threshold: content.imageOcrThreshold,
        },
      }));
    }
  } else if (result.kind === "xlsx") {
    coverage = { ...result.document.content.coverage };

    for (const sheet of result.document.content.sheets) {
      units.push(createUnit({
        unitId: `sheet-${sheet.sheetNumber}`,
        reference: {
          kind: "worksheet",
          sheetNumber: sheet.sheetNumber,
          sheetName: sheet.sheetName,
        },
        contentFormat: "structured_cells",
        content: JSON.stringify(sheet, null, 2),
        reviewStatus: "pending_review",
        reviewFile: `sheet-${sheet.sheetNumber}-review.json`,
        score: null,
        reasons: [...result.document.review.reasons],
        regions: [],
      }));
    }
  }

  if (result.kind === "csv") {
    const content = result.document.content;
    coverage = { ...content.coverage };

    units.push(createUnit({
      unitId: "csv-table",
      reference: {
        kind: "csv_table",
        tableName: content.table.sheetName,
      },
      contentFormat: "structured_cells",
      content: JSON.stringify(content.table, null, 2),
      reviewStatus: "pending_review",
      reviewFile: "csv-review.json",
      score: null,
      reasons: [...result.document.review.reasons],
      regions: [],
    }));
  }

  if (units.length === 0) {
    throw new Error("No reviewable content was produced.");
  }

  const requiresReview = units.some(
    unit => unit.reviewStatus === "pending_review",
  );

  if (requiresReview !== result.document.review.requiresHumanReview) {
    throw new Error("Document and content review decisions do not match.");
  }

  return {
    schemaVersion: 1,
    documentId: result.document.documentId,
    fileKind: result.kind,
    source: {
      ...result.document.source,
      storedFile: originalFile,
    },
    policyVersion: result.document.review.policyVersion,
    threshold: result.document.review.threshold,
    score: result.document.review.score,
    reviewStatus: requiresReview ? "pending_review" : "auto_accepted",
    coverage,
    units,
  };
}
