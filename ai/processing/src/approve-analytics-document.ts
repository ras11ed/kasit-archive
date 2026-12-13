import {
  buildAnalyticsDocumentDraft,
} from "./build-analytics-document-draft.js";
import {
  analyticsReviewSchema,
} from "./analytics-review-schema.js";
import { parseAnalyticsNumber } from "./analytics-facts.js";
import { contentHash } from "./reviewable-document.js";

type CellReference = {
  tableId: string;
  rowNumber: number;
  columnNumber: number;
};

function cellKey(source: CellReference): string {
  return JSON.stringify([
    source.tableId,
    source.rowNumber,
    source.columnNumber,
  ]);
}

export async function approveAnalyticsDocument(
  acceptedFilePath: string,
  plan: unknown,
  reviewInput: unknown,
) {
  const draft = await buildAnalyticsDocumentDraft(
    acceptedFilePath,
    plan,
  );

  const review = analyticsReviewSchema.parse(reviewInput);

  if (
    review.documentId !== draft.documentId ||
    review.sourceSha256 !== draft.sourceSha256 ||
    review.acceptedFileSha256 !== draft.acceptedFileSha256 ||
    review.draftHash !== draft.draftHash
  ) {
    throw new Error(
      "Analytics source or draft changed; review it again.",
    );
  }

  const originalFacts = draft.tables.flatMap(
    table => table.facts,
  );

  const sourceKeys = new Set(
    originalFacts.map(fact => cellKey(fact.cell.source)),
  );

  const decisions = new Map(
    review.decisions.map(decision => [
      cellKey(decision.source),
      decision,
    ]),
  );

  if (
    !originalFacts.length ||
    sourceKeys.size !== originalFacts.length ||
    decisions.size !== sourceKeys.size ||
    [...decisions.keys()].some(key => !sourceKeys.has(key))
  ) {
    throw new Error(
      "Provide exactly one decision for every source value.",
    );
  }

  const excluded: Array<{
    source: typeof originalFacts[number]["cell"]["source"];
    metric: string;
    reason: string;
  }> = [];

  const approvedOrigins = new Set<string>();

  const facts = originalFacts.flatMap(fact => {
    const decision = decisions.get(
      cellKey(fact.cell.source),
    )!;

    if (decision.action === "exclude") {
      excluded.push({
        source: fact.cell.source,
        metric: fact.metric,
        reason: decision.reason,
      });

      return [];
    }

    if (
      decision.action === "approve" &&
      (
        fact.numericStatus !== "parsed" ||
        fact.issues.length ||
        fact.value === null
      )
    ) {
      throw new Error(
        "Correct or exclude a flagged value before approval.",
      );
    }

    const overrides: Record<string, string> =
      decision.action === "correct"
        ? decision.correctedDimensions ?? {}
        : {};

    const knownDimensions = new Set(
      fact.dimensions.map(item => item.key),
    );

    if (
      Object.keys(overrides).some(
        key => !knownDimensions.has(key),
      )
    ) {
      throw new Error(
        "A correction contains an unknown dimension.",
      );
    }

    const dimensions = fact.dimensions.map(item => {
      const value = Object.hasOwn(overrides, item.key)
        ? overrides[item.key]!
        : item.value;

      if (value === null || !value.trim()) {
        throw new Error(
          "Resolve missing dimensions before approval.",
        );
      }

      return { ...item, value };
    });

    const candidate = decision.action === "correct"
      ? decision.correctedValue
      : fact.value;

    if (candidate === null) {
      throw new Error("An approved value is required.");
    }

    const numeric = parseAnalyticsNumber(candidate, {
      valueType: fact.valueType,
      decimalSeparator: ".",
      groupSeparator: "",
    });

    if (numeric.status !== "parsed") {
      throw new Error(
        "Corrected value does not match its numeric type.",
      );
    }

    const source = fact.cell.source;
    const origin = source.origin;

    const originKey = JSON.stringify([
      source.unitId,
      source.tableId,
      origin?.rowNumber ?? source.rowNumber,
      origin?.columnNumber ?? source.columnNumber,
      origin?.cellAddress ?? source.cellAddress,
    ]);

    if (approvedOrigins.has(originKey)) {
      throw new Error(
        "The same original numeric cell cannot be approved twice.",
      );
    }

    approvedOrigins.add(originKey);

    return [{
      ...fact,

      factId: contentHash(JSON.stringify([
        draft.documentId,
        draft.sourceSha256,
        originKey,
      ])),

      originalValue: fact.value,
      originalDimensions: fact.dimensions,
      extractionIssues: fact.issues,

      value: numeric.value,
      dimensions,
      numericStatus: "parsed" as const,
      issues: [],
      reviewStatus: "approved" as const,
      reviewAction: decision.action,
    }];
  });

  const result = {
    schemaVersion: 1 as const,
    documentId: draft.documentId,
    fileName: draft.fileName,
    fileKind: draft.fileKind,
    sourceSha256: draft.sourceSha256,
    acceptedFileSha256: draft.acceptedFileSha256,
    draftHash: draft.draftHash,
    academicYear: draft.academicYear,
    snapshotDate: draft.snapshotDate,
    sourceCoverage: draft.sourceCoverage,
    reviewStatus: "approved" as const,

    coverage:
      draft.blockedUnits.length ||
      draft.unmappedTableIds.length ||
      excluded.length
        ? "partial" as const
        : "not_verified" as const,

    facts,
    excluded,
    unmappedTableIds: draft.unmappedTableIds,
    blockedUnits: draft.blockedUnits,
    review,
  };

  return {
    ...result,
    approvalHash: contentHash(JSON.stringify(result)),
  };
}