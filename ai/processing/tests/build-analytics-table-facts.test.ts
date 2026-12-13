import assert from "node:assert/strict";
import test from "node:test";
import { tableToData } from "../src/build-index-document.js";
import {
  expandAnalyticsTable,
  readGeneralHeaders,
  defineAnalyticsColumns,
  defineAnalyticsRows,
  type GeneralAnalyticsTable,
} from "../src/analytics-facts.js";
import {
  buildAnalyticsTableFacts,
} from "../src/build-analytics-table-facts.js";

function htmlTable(html: string): GeneralAnalyticsTable {
  const data = tableToData(html);

  return {
    tableId: "page-1:table-1",
    unitId: "page-1",
    reference: { kind: "pdf_page", pageNumber: 1 },
    acceptedContentHash: "a".repeat(64),
    format: "html",
    data,
    grid: expandAnalyticsTable(data),
    issues: [],
    reviewStatus: "pending_review",
  };
}

function configuration(
  table: GeneralAnalyticsTable,
  valueType: "integer" | "decimal" | "percentage" = "integer",
  roles: Array<{
    rowNumber: number;
    role: "detail" | "grand_total";
  }> = [{ rowNumber: 2, role: "detail" }],
) {
  const columns = {
    headerHash: readGeneralHeaders(table, [1]).headerHash,
    columns: [
      { columnNumber: 1, role: "dimension", key: "department" },
      {
        columnNumber: 2,
        role: "measure",
        metric: "example_metric",
        unit: valueType === "percentage" ? "%" : "count",
        valueType,
      },
    ],
  };

  const rows = {
    mappingHash: defineAnalyticsColumns(
      table, [1], columns,
    ).mappingHash,
    rows: roles,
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

  return { columns, rows, numbers };
}

test("links values to source cells and keeps totals separate", () => {
  const table = htmlTable(
    "<table><tr><th>Department</th><th>Count</th></tr>" +
    "<tr><td>0012</td><td>0</td></tr>" +
    "<tr><td>Total</td><td></td></tr></table>",
  );

  const c = configuration(table, "integer", [
    { rowNumber: 2, role: "detail" },
    { rowNumber: 3, role: "grand_total" },
  ]);

  const result = buildAnalyticsTableFacts(
    table, [1], c.columns, c.rows, c.numbers,
  );

  const [detail, total] = result.facts;

  assert.equal(detail!.value, "0");
  assert.equal(detail!.dimensions[0]!.value, "0012");
  assert.equal(detail!.cell.source.rowNumber, 2);
  assert.equal(detail!.cell.source.columnNumber, 2);

  assert.deepEqual(detail!.cell.source.reference, {
    kind: "pdf_page",
    pageNumber: 1,
  });

  assert.equal(total!.rowRole, "grand_total");
  assert.equal(total!.value, null);
  assert.ok(total!.issues.includes("missing_value"));
  assert.equal(result.reviewStatus, "pending_review");
});

test("rejects invalid numeric format mappings", () => {
  const table = htmlTable(
    "<table><tr><th>A</th><th>B</th></tr>" +
    "<tr><td>X</td><td>4</td></tr></table>",
  );

  const c = configuration(table);

  const build = (numbers: unknown) =>
    buildAnalyticsTableFacts(
      table, [1], c.columns, c.rows, numbers,
    );

  assert.throws(() => build({
    ...c.numbers,
    rowMappingHash: "outdated",
  }));

  assert.throws(() => build({
    ...c.numbers,
    columns: [],
  }));

  assert.throws(() => build({
    ...c.numbers,
    columns: [c.numbers.columns[0], c.numbers.columns[0]],
  }));

  assert.throws(() => build({
    ...c.numbers,
    columns: [{
      ...c.numbers.columns[0],
      columnNumber: 99,
    }],
  }));
});

test("handles Excel percentage results and missing formula results", () => {
  const table: GeneralAnalyticsTable = {
    tableId: "sheet-1:table-1",
    unitId: "sheet-1",
    format: "structured_cells",
    reference: {
      kind: "worksheet",
      sheetNumber: 1,
      sheetName: "Rates",
    },
    acceptedContentHash: "a".repeat(64),
    grid: null,
    issues: [],
    reviewStatus: "pending_review",
    data: {
      sheetNumber: 1,
      sheetName: "Rates",
      rows: [
        {
          rowNumber: 1,
          cells: [
            { address: "A1", columnNumber: 1, text: "Department" },
            { address: "B1", columnNumber: 2, text: "Rate" },
          ],
        },
        {
          rowNumber: 2,
          cells: [
            { address: "A2", columnNumber: 1, text: "A" },
            {
              address: "B2",
              columnNumber: 2,
              text: "12.5%",
              value: { formula: "1/8", result: 0.125 },
              formula: "1/8",
              numberFormat: "0.0%",
            },
          ],
        },
      ],
    },
  };

  const c = configuration(table, "percentage");

  assert.throws(() => buildAnalyticsTableFacts(
    table, [1], c.columns, c.rows, c.numbers,
  ));

  const numbers = {
    ...c.numbers,
    columns: [{
      ...c.numbers.columns[0],
      percentageScale: "fraction",
    }],
  };

  const build = () => buildAnalyticsTableFacts(
    table, [1], c.columns, c.rows, numbers,
  );

  const result = build();

  assert.equal(result.facts[0]!.value, "12.5");
  assert.equal(result.facts[0]!.cell.source.cellAddress, "B2");
  assert.equal(result.facts[0]!.cell.numberFormat, "0.0%");
  assert.equal(result.facts[0]!.reviewStatus, "pending_review");

  const data = table.data as {
    rows: Array<{
      cells: Array<Record<string, unknown>>;
    }>;
  };

  const cell = data.rows[1]!.cells[1]!;

  cell.value = { formula: "29/100", result: 0.29 };
  cell.formula = "29/100";
  cell.text = "29%";

  assert.equal(build().facts[0]!.value, "29");

  cell.value = { formula: "29/100" };

  const missing = build();

  assert.equal(missing.facts[0]!.value, null);
  assert.ok(
    missing.facts[0]!.issues.includes("formula_result_missing"),
  );
});

test("flags merged measure cells for review", () => {
  const table = htmlTable(
    "<table><tr><th>A</th><th>B</th></tr>" +
    '<tr><td>X</td><td rowspan="2">10</td></tr>' +
    "<tr><td>Y</td></tr></table>",
  );

  const c = configuration(table, "integer", [
    { rowNumber: 2, role: "detail" },
    { rowNumber: 3, role: "detail" },
  ]);

  const result = buildAnalyticsTableFacts(
    table, [1], c.columns, c.rows, c.numbers,
  );

  assert.ok(result.facts.every(fact =>
    fact.value === null &&
    fact.issues.includes("merged_measure_requires_review"),
  ));
});