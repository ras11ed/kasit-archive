import { createHash } from "node:crypto";
import { z } from "zod";
import { hashSchema } from "./document-schemas.js";
import { contentHash } from "./reviewable-document.js";
import {
  loadAcceptedDocumentWithBytes,
} from "./load-accepted-document.js";
import {
  buildGeneralAnalyticsDraft,
} from "./analytics-facts.js";
import {
  buildAnalyticsTableFacts,
} from "./build-analytics-table-facts.js";

const tablePlanSchema = z.object({
  tableId: z.string().trim().min(1),
  headerRows: z.array(z.number().int().positive()),
  columns: z.unknown(),
  rows: z.unknown(),
  numbers: z.unknown(),
}).strict();

export async function buildAnalyticsDocumentDraft(
  acceptedFilePath: string,
  input: unknown,
) {
  const { document, acceptedBytes } =
    await loadAcceptedDocumentWithBytes(acceptedFilePath);

  const source = buildGeneralAnalyticsDraft(document);

  const plan = z.object({
    documentId: z.string().trim().min(1),
    sourceSha256: hashSchema,
    tables: z.array(tablePlanSchema).min(1),
  }).strict().parse(input);

  if (
    plan.documentId !== source.documentId ||
    plan.sourceSha256 !== source.sourceSha256
  ) {
    throw new Error(
      "Analytics plan belongs to a different source.",
    );
  }

  const seen = new Set<string>();

  const tables = plan.tables.map(item => {
    if (seen.has(item.tableId)) {
      throw new Error(
        "Duplicate planned table: " + item.tableId,
      );
    }

    seen.add(item.tableId);

    const table = source.tables.find(
      candidate => candidate.tableId === item.tableId,
    );

    if (!table) {
      throw new Error(
        "Unknown source table: " + item.tableId,
      );
    }

    return buildAnalyticsTableFacts(
      table,
      item.headerRows,
      item.columns,
      item.rows,
      item.numbers,
    );
  }).sort((a, b) =>
    a.mapping.tableId.localeCompare(b.mapping.tableId),
  );

  const unmappedTableIds = source.tables
    .filter(table => !seen.has(table.tableId))
    .map(table => table.tableId)
    .sort();

  const hasNumericIssues = tables.some(table =>
    table.facts.some(fact => fact.issues.length > 0),
  );

  const result = {
    schemaVersion: 1 as const,
    documentId: source.documentId,
    fileName: source.fileName,
    fileKind: source.fileKind,
    sourceSha256: source.sourceSha256,

    acceptedFileSha256: createHash("sha256")
      .update(acceptedBytes)
      .digest("hex"),

    sourceCoverage: source.sourceCoverage,
    academicYear: null,
    snapshotDate: null,
    reviewStatus: "pending_review" as const,

    coverage:
      source.blockedUnits.length ||
      unmappedTableIds.length ||
      hasNumericIssues
        ? "partial" as const
        : "not_verified" as const,

    tables,
    unmappedTableIds,
    blockedUnits: source.blockedUnits,
  };

  return {
    ...result,
    draftHash: contentHash(JSON.stringify(result)),
  };
}