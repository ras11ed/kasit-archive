import { gridMismatch, type TableGrid } from "./table-scan.js";
import type { OcrPage } from "./ocr-provider.js";

type ReviewReason =
  | "table_grid_mismatch"
  | "empty_text"
  | "human_review_required"
  | "missing_blocks"
  | "missing_confidence"
  | "missing_table_confidence"
  | "unverified_table_structure"
  | "invalid_table_structure"
  | "unresolved_image_region"
  | "figure_annotation_requires_review"
  | "low_confidence";

interface RegionAssessment {
  blockIndex: number;
  type: string;
  score: number | null;
  requiresHumanReview: boolean;
}

function confidenceLevel(score: number | null) {
  if (score === null) return null;
  if (score >= 0.9) return "high" as const;
  if (score >= 0.7) return "medium" as const;
  return "low" as const;
}

function asRecord(
  value: unknown,
): Record<string, unknown> | null {
  return typeof value === "object" && value !== null
    ? value as Record<string, unknown>
    : null;
}

function getContentScore(block: Record<string, unknown>) {
  const confidence = asRecord(block.confidenceScores);
  const score = confidence?.averageContentConfidenceScore;

  return typeof score === "number" &&
    Number.isFinite(score) &&
    score >= 0 &&
    score <= 1
    ? score
    : null;
}

type TableValidation = { tableId: string; status: "verified" | "unverified" | "invalid"; issues: readonly unknown[] };

type ReviewPage = OcrPage & {
  tableValidation?: readonly TableValidation[];
  tableGrid?: TableGrid;
};

function assessPage(page: ReviewPage, threshold: number) {
  const reasons = new Set<ReviewReason>(["human_review_required"]);
  const regions: RegionAssessment[] = [];
  const scoredTableIds = new Set<string>();
  const tableValidation: TableValidation[] = [];

  let lowestScore = 1;
  let incompleteScores = false;

  if ((page.figureAnnotations?.length ?? 0) > 0) {
    incompleteScores = true;
    reasons.add("figure_annotation_requires_review");
  }

  // An OCR image placeholder does not contain its transcribed text.
  if (
    /!\[[^\]\r\n]*\]\(\s*<?img-\d+\.[^)\s>]+>?(?:\s+[^)]*)?\)/i
      .test(page.markdown)
  ) {
    incompleteScores = true;
    reasons.add("unresolved_image_region");
  }

  if (page.tableGrid && gridMismatch(page.tableGrid, page.tables ?? [])) {
    reasons.add("table_grid_mismatch");
  }

  if (!page.markdown.trim()) {
    reasons.add("empty_text");
  }

  if (!Array.isArray(page.blocks) || page.blocks.length === 0) {
    reasons.add("missing_blocks");
    incompleteScores = true;
  } else {
    page.blocks.forEach((value, blockIndex) => {
      const block = asRecord(value);

      if (block?.type === "image") {
        incompleteScores = true;

        const annotation = page.figureAnnotations?.find(
          item => item.imageId === block.imageId,
        );

        reasons.add(
          annotation?.status === "extracted"
            ? "figure_annotation_requires_review"
            : "unresolved_image_region",
        );

        regions.push({
          blockIndex,
          type: "image",
          score: null,
          requiresHumanReview: true,
        });

        return;
      }

      const type =
        typeof block?.type === "string" ? block.type : "unknown";

      const score = block ? getContentScore(block) : null;

      if (score === null) {
        incompleteScores = true;
        reasons.add("missing_confidence");
      } else {
        lowestScore = Math.min(lowestScore, score);

        if (score < threshold) {
          reasons.add("low_confidence");
        }

        if (
          block?.type === "table" &&
          typeof block.tableId === "string"
        ) {
          scoredTableIds.add(block.tableId);
        }
      }

      regions.push({
        blockIndex,
        type,
        score,
        requiresHumanReview: score === null || score < threshold,
      });
    });
  }

  if (regions.length === 0) {
    incompleteScores = true;
    reasons.add("missing_confidence");
  }

  for (const value of page.tables ?? []) {
    const table = asRecord(value);

    const validation = page.tableValidation?.find(item => item.tableId === table?.id);
    if (validation) tableValidation.push(validation);
    else tableValidation.push({
      tableId: typeof table?.id === "string" ? table.id : "",
      status: "unverified",
      issues: [{ code: "missing_source_context", pageNumber: page.pageNumber, tableId: table?.id ?? null, row: null, column: null }],
    });
    if (validation?.status === "invalid") reasons.add("invalid_table_structure");
    else if (validation?.status !== "verified") reasons.add("unverified_table_structure");

    if (
      typeof table?.content !== "string" ||
      !table.content.trim()
    ) {
      incompleteScores = true;
      reasons.add("missing_table_confidence");
    }

    if (
      typeof table?.id !== "string" ||
      !scoredTableIds.has(table.id)
    ) {
      incompleteScores = true;
      reasons.add("missing_table_confidence");
    }
  }
  const score = incompleteScores ? null : lowestScore;
  return {
    pageNumber: page.pageNumber,
    score,
    confidenceLevel: confidenceLevel(score),
    requiresHumanReview: reasons.size > 0,
    reasons: [...reasons],
    regions,
    tableValidation,
  };
}

export function assessOcrDocument(
  pages: readonly ReviewPage[],
  threshold = 0.9,
) {
  if (
    !Number.isFinite(threshold) ||
    threshold <= 0 ||
    threshold > 1
  ) {
    throw new Error("Review threshold must be greater than 0 and at most 1.");
  }

  if (pages.length === 0) {
    throw new Error("At least one OCR page is required.");
  }

  const seenPages = new Set<number>();

  for (const page of pages) {
    if (
      !Number.isSafeInteger(page.pageNumber) ||
      page.pageNumber < 1 ||
      seenPages.has(page.pageNumber)
    ) {
      throw new Error("Invalid or duplicate OCR page number.");
    }

    seenPages.add(page.pageNumber);
  }

  const assessments = pages.map(page => assessPage(page, threshold));

  let documentScore: number | null = 1;

  for (const page of assessments) {
    if (page.score === null) {
      documentScore = null;
      break;
    }

    documentScore = Math.min(documentScore, page.score);
  }

  const requiresHumanReview = assessments.some(
    page => page.requiresHumanReview,
  );

  return {
    policyVersion: "ocr-human-review-v3" as const,
    threshold,
    score: documentScore,
    confidenceLevel: confidenceLevel(documentScore),
    decision: requiresHumanReview
      ? "needs_review" as const
      : "auto_accepted" as const,
    requiresHumanReview,
    pages: assessments,
  };
}
