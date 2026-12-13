import {
  loadApprovedAnalytics,
  saveApprovedAnalytics,
} from "../src/approved-analytics-storage.js";

import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ExcelJS from "exceljs";

import { processAndSaveFile } from "../src/process-and-save.js";
import { completeStoredReview } from "../src/accept-document-cli.js";
import { loadAcceptedDocument } from "../src/load-accepted-document.js";
import {
  buildGeneralAnalyticsDraft,
  readGeneralHeaders,
  defineAnalyticsColumns,
  defineAnalyticsRows,
} from "../src/analytics-facts.js";
import {
  buildAnalyticsDocumentDraft,
} from "../src/build-analytics-document-draft.js";
import {
  approveAnalyticsDocument,
} from "../src/approve-analytics-document.js";

async function fixture(
  context: TestContext,
  input?: { fileName: string; data: Uint8Array },
) {
  const root = await mkdtemp(
    join(tmpdir(), "kasit-analytics-approval-"),
  );

  context.after(() => rm(root, {
    recursive: true,
    force: true,
  }));

  const bytes = input?.data ?? Buffer.from(
    "department,count\nA,0\nB,\nTotal,12\n",
    "utf8",
  );

  const output = await processAndSaveFile({
    documentId: "analytics-approval-fixture",
    fileName: input?.fileName ?? "counts-2024-2025.csv",
    data: bytes,
  }, {
    limits: {
      maxFileBytes: 2000000,
      maxPages: 10,
      maxImagePixels: 1000000,
      docx: {
        maxImages: 10,
        maxTotalImageBytes: 1000000,
      },
      xlsx: {
        maxSheets: 5,
        maxRowsPerSheet: 100,
        maxColumnsPerSheet: 20,
        maxCells: 1000,
      },
    },
  }, root);

  const accepted = await completeStoredReview(
    output.saved.outputDirectory,
    { reviewerName: "Fixture reviewer" },
  );

  const document = await loadAcceptedDocument(
    accepted.acceptedPath,
  );

  const table = buildGeneralAnalyticsDraft(document).tables[0]!;
  assert.ok(table);

  const columns = {
    headerHash: readGeneralHeaders(table, [1]).headerHash,
    columns: [
      { columnNumber: 1, role: "dimension", key: "department" },
      {
        columnNumber: 2,
        role: "measure",
        metric: "student_count",
        unit: "count",
        valueType: "integer",
      },
    ],
  };

  const rows = {
    mappingHash: defineAnalyticsColumns(
      table, [1], columns,
    ).mappingHash,
    rows: [
      { rowNumber: 2, role: "detail" },
      { rowNumber: 3, role: "detail" },
      { rowNumber: 4, role: "grand_total" },
    ],
  };

  const numbers = {
    rowMappingHash: defineAnalyticsRows(
      table, [1], columns, rows,
    ).rowMappingHash,
    columns: [{
      columnNumber: 2,
      decimalSeparator: ".",
      groupSeparator: ",",
    }],
  };

  const plan = {
    documentId: document.documentId,
    sourceSha256: document.source.sha256,
    tables: [{
      tableId: table.tableId,
      headerRows: [1],
      columns,
      rows,
      numbers,
    }],
  };

  const draft = await buildAnalyticsDocumentDraft(
    accepted.acceptedPath,
    plan,
  );

  const source = (rowNumber: number) => ({
    tableId: table.tableId,
    rowNumber,
    columnNumber: 2,
  });

  const review = {
    schemaVersion: 1,
    documentId: draft.documentId,
    sourceSha256: draft.sourceSha256,
    acceptedFileSha256: draft.acceptedFileSha256,
    draftHash: draft.draftHash,
    approval: {
      method: "human",
      reviewerName: "Analytics fixture reviewer",
      reviewedAt: new Date().toISOString(),
    },
    decisions: [
      { source: source(2), action: "approve" },
      {
        source: source(3),
        action: "correct",
        correctedValue: "3",
        reason: "Compared with original.",
      },
      {
        source: source(4),
        action: "exclude",
        reason: "Total excluded from detail scope.",
      },
    ],
  };

  return {
    output,
    acceptedPath: accepted.acceptedPath,
    bytes: Buffer.from(bytes),
    plan,
    review,
    source,
  };
}

test("approves, corrects and excludes values while retaining sources", async context => {
  const f = await fixture(context);

  const result = await approveAnalyticsDocument(
    f.acceptedPath, f.plan, f.review,
  );

  assert.deepEqual(
    result.facts.map(fact => fact.value),
    ["0", "3"],
  );

  assert.equal(result.facts[0]!.cell.source.cellAddress, "B2");
  assert.equal(result.facts[1]!.originalValue, null);
  assert.equal(result.facts[1]!.cell.rawText, "");
  assert.equal(result.excluded.length, 1);
  assert.equal(result.coverage, "partial");
  assert.equal(result.reviewStatus, "approved");
  assert.equal(result.academicYear, null);

  assert.match(result.facts[0]!.factId, /^[a-f0-9]{64}$/);

  const repeated = await approveAnalyticsDocument(
    f.acceptedPath, f.plan, f.review,
  );

  assert.equal(repeated.approvalHash, result.approvalHash);

  assert.deepEqual(
    await readFile(f.output.saved.originalPath),
    f.bytes,
  );
});

test("rejects stale, foreign, missing and duplicate review decisions", async context => {
  const f = await fixture(context);

  const invalidReviews = [
    { ...f.review, draftHash: "f".repeat(64) },
    { ...f.review, documentId: "different-document" },
    { ...f.review, sourceSha256: "e".repeat(64) },
    { ...f.review, acceptedFileSha256: "d".repeat(64) },
    {
      ...f.review,
      decisions: f.review.decisions.slice(0, 2),
    },
    {
      ...f.review,
      decisions: [
        ...f.review.decisions,
        f.review.decisions[0],
      ],
    },
    {
      ...f.review,
      decisions: [
        f.review.decisions[0],
        {
          ...f.review.decisions[1],
          source: f.source(99),
        },
        f.review.decisions[2],
      ],
    },
  ];

  for (const review of invalidReviews) {
    await assert.rejects(() => approveAnalyticsDocument(
      f.acceptedPath, f.plan, review,
    ));
  }
});

test("requires valid corrections for flagged values and dimensions", async context => {
  const f = await fixture(context);

  const build = (middle: unknown) => approveAnalyticsDocument(
    f.acceptedPath,
    f.plan,
    {
      ...f.review,
      decisions: [
        f.review.decisions[0],
        middle,
        f.review.decisions[2],
      ],
    },
  );

  await assert.rejects(() => build({
    source: f.source(3),
    action: "approve",
  }), /flagged value/);

  await assert.rejects(() => build({
    source: f.source(3),
    action: "correct",
    correctedValue: "1.5",
    reason: "Checked.",
  }), /numeric type/);

  await assert.rejects(() => build({
    source: f.source(3),
    action: "correct",
    correctedValue: "3",
    correctedDimensions: { unknown: "X" },
    reason: "Checked.",
  }), /unknown dimension/);
});

test("rejects an original changed after numeric review preparation", async context => {
  const f = await fixture(context);

  await writeFile(
    f.output.saved.originalPath,
    "Changed original.",
    "utf8",
  );

  await assert.rejects(() => approveAnalyticsDocument(
    f.acceptedPath, f.plan, f.review,
  ), /Stored original changed/);
});

test("rejects a changed accepted-file snapshot", async context => {
  const f = await fixture(context);

  const content = await readFile(f.acceptedPath, "utf8");
  await writeFile(f.acceptedPath, content + "\n", "utf8");

  await assert.rejects(() => approveAnalyticsDocument(
    f.acceptedPath, f.plan, f.review,
  ), /source or draft changed/);
});

test("prevents approving the same merged Excel source cell twice", async context => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Counts");

  sheet.addRows([
    ["department", "count"],
    ["A", 10],
    ["B", null],
    ["Total", 10],
  ]);

  sheet.mergeCells("B2:B3");

  const f = await fixture(context, {
    fileName: "merged.xlsx",
    data: new Uint8Array(await workbook.xlsx.writeBuffer()),
  });

  const first = {
    source: f.source(2),
    action: "correct",
    correctedValue: "10",
    reason: "Verified merged value.",
  };

  const second = {
    source: f.source(3),
    action: "correct",
    correctedValue: "10",
    reason: "Verified merged value.",
  };

  await assert.rejects(() => approveAnalyticsDocument(
    f.acceptedPath,
    f.plan,
    {
      ...f.review,
      decisions: [
        first,
        second,
        f.review.decisions[2],
      ],
    },
  ), /cannot be approved twice/);

  const result = await approveAnalyticsDocument(
    f.acceptedPath,
    f.plan,
    {
      ...f.review,
      decisions: [
        first,
        {
          source: f.source(3),
          action: "exclude",
          reason: "Same merged source cell.",
        },
        f.review.decisions[2],
      ],
    },
  );

  assert.equal(result.facts.length, 1);
  assert.equal(result.facts[0]!.value, "10");
  assert.equal(
    result.facts[0]!.cell.source.origin?.cellAddress,
    "B2",
  );
});
test("saves distinct analytics files and reloads verified values", async context => {
  const f = await fixture(context);
  const first = await saveApprovedAnalytics(f.acceptedPath, f.plan, f.review);
  const second = await saveApprovedAnalytics(f.acceptedPath, f.plan, f.review);

  assert.notEqual(first.filePath, second.filePath);

  const loaded = await loadApprovedAnalytics(first.filePath);
  assert.deepEqual(loaded, first.approved);
  assert.equal(loaded.approvalHash, second.approved.approvalHash);
  assert.deepEqual(loaded.facts.map(fact => fact.value), ["0", "3"]);
  assert.equal(loaded.facts[0]?.cell.source.cellAddress, "B2");
});

test("rejects saved analytics when a stored value changes", async context => {
  const f = await fixture(context);
  const { filePath } = await saveApprovedAnalytics(f.acceptedPath, f.plan, f.review);

  const stored = JSON.parse(await readFile(filePath, "utf8"));
  stored.facts[0].value = "999";
  await writeFile(filePath, JSON.stringify(stored), "utf8");

  await assert.rejects(
    () => loadApprovedAnalytics(filePath),
    /Saved analytics changed after approval/,
  );
});
