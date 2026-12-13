import assert from "node:assert/strict";
import test from "node:test";
import { tableToData } from "../src/build-index-document.js";
import {
  expandAnalyticsTable,
  inspectOcrTableStructure,
  matchNativeTable,
  compareOcrTableWithNative,
  readGeneralHeaders,
  defineAnalyticsColumns,
  defineAnalyticsRows,
  parseAnalyticsNumber,
  createAnalyticsCellReader,
} from "../src/analytics-facts.js";
test("expands headers while preserving origins, zero and missing cells", () => {
  const data = tableToData([
    "<table>",
    '<tr><th rowspan="2">التخصص</th>',
    '<th colspan="2">البكالوريوس</th></tr>',
    "<tr><th>س 1</th><th>س 2</th></tr>",
    "<tr><td>أ</td><td>0</td><td>12</td></tr>",
    "<tr><td>ب</td><td></td></tr>",
    "</table>",
  ].join(""));

  const grid = expandAnalyticsTable(data);

  assert.deepEqual(
    grid.map(row => row.map(cell => cell?.text ?? null)),
    [
      ["التخصص", "البكالوريوس", "البكالوريوس"],
      ["التخصص", "س 1", "س 2"],
      ["أ", "0", "12"],
      ["ب", "", null],
    ],
  );

  assert.equal(grid[1][0]?.isOrigin, false);
  assert.equal(grid[1][0]?.sourceRowNumber, 1);
  assert.equal(grid[1][0]?.sourceColumnNumber, 1);
  assert.equal(grid[2][1]?.isOrigin, true);
});

test("rejects overlapping cells instead of overwriting their values", () => {
  const data = tableToData([
    "<table>",
    '<tr><td>A</td><td rowspan="2">B</td></tr>',
    '<tr><td colspan="2">C</td></tr>',
    "</table>",
  ].join(""));

  assert.throws(
    () => expandAnalyticsTable(data),
    /Overlapping table cells/,
  );
});

test("keeps a complete OCR table unverified without native evidence", () => {
  const result = inspectOcrTableStructure(
    "<table><tr><th>Item</th><th>Value</th></tr>" +
      "<tr><td>A</td><td>0</td></tr></table>",
    1,
    "table-1",
  );

  assert.equal(result.status, "unverified");
  assert.deepEqual(result.issues, []);
});

test("reports uncovered grid cells with their location", () => {
  const result = inspectOcrTableStructure(
    "<table><tr><td>A</td><td>1</td></tr>" +
      "<tr><td>B</td></tr></table>",
    2,
    "table-2",
  );

  assert.equal(result.status, "unverified");
  assert.deepEqual(result.issues, [{
    code: "uncovered_cell",
    pageNumber: 2,
    tableId: "table-2",
    row: 2,
    column: 2,
  }]);
});

test("reports structures the existing grid cannot expand", () => {
  const result = inspectOcrTableStructure(
    '<table><tr><td>A</td><td rowspan="2">B</td></tr>' +
      '<tr><td colspan="2">C</td></tr></table>',
    3,
    "table-3",
  );

  assert.equal(result.status, "unverified");
  assert.deepEqual(result.issues, [{
    code: "unsupported_structure",
    pageNumber: 3,
    tableId: "table-3",
    row: null,
    column: null,
  }]);
});

test("matches a single native table using distinct text anchors", () => {
  const html =
    "<table><tr><th>Department</th><th>Count</th></tr>" +
    "<tr><td>Science</td><td>12</td></tr></table>";
  const candidates = [
    {
      tableId: "native-1",
      rows: [{ items: [
        { text: "Department" },
        { text: "Count" },
        { text: "Science" },
      ] }],
    },
    {
      tableId: "native-2",
      rows: [{ items: [{ text: "Budget" }, { text: "Amount" }] }],
    },
  ];

  assert.equal(matchNativeTable(html, candidates), "native-1");
});

test("leaves a match unresolved when candidates share the anchors", () => {
  const html =
    "<table><tr><th>Item</th><th>Value</th></tr></table>";
  const rows = [{ items: [{ text: "Item" }, { text: "Value" }] }];

  assert.equal(
    matchNativeTable(html, [
      { tableId: "native-1", rows },
      { tableId: "native-2", rows },
    ]),
    null,
  );
});

test("verifies an exact simple native table and detects a shifted value", () => {
  const rows = [
    { items: [{ text: "Item" }, { text: "A" }, { text: "B" }] },
    { items: [{ text: "One" }, { text: "10" }, { text: "20" }] },
    { items: [{ text: "Two" }, { text: "30" }, { text: "40" }] },
  ];
  const html = "<table><tr><th>Item</th><th>A</th><th>B</th></tr>" +
    "<tr><td>One</td><td>10</td><td>20</td></tr>" +
    "<tr><td>Two</td><td>30</td><td>40</td></tr></table>";
  assert.equal(compareOcrTableWithNative(html, 1, "t", rows).status, "verified");
  const shifted = compareOcrTableWithNative(html.replace("<td>40</td>", "<td>41</td>"), 1, "t", rows);
  assert.equal(shifted.status, "invalid");
  assert.ok(shifted.issues.some(issue => issue.code === "numeric_sequence_mismatch" && issue.row === 3));
});

test("both verified and invalid tables require human review", async () => {
  const { assessOcrDocument } = await import("../src/assess-ocr-review.js");
  const page = {
    pageNumber: 1,
    markdown: "table",
    tables: [{ id: "t", content: "<table></table>" }],
    blocks: [{ type: "table", tableId: "t", confidenceScores: { averageContentConfidenceScore: 0.99 } }],
    tableValidation: [{ tableId: "t", status: "verified" as const, issues: [] }],
  };
  assert.equal(assessOcrDocument([page]).decision, "needs_review");
  assert.equal(assessOcrDocument([{ ...page, tableValidation: [{ tableId: "t", status: "invalid", issues: [] }] }]).decision, "needs_review");
});

test("a verified native PDF table still requires human review", async () => {
  const { processPdfDocument } = await import("../src/process-document.js");
  const lines = [
    ["Item", "AmountA", "AmountB"],
    ["One", "10", "20"],
    ["Two", "30", "40"],
  ];
  const stream = lines.flatMap((line, row) => line.map((word, column) =>
    `BT /F1 12 Tf ${[20, 110, 210][column]} ${240 - row * 18} Td (${word}) Tj ET`,
  )).join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const content = "<table><tr><th>Item</th><th>AmountA</th><th>AmountB</th></tr>" +
    "<tr><td>One</td><td>10</td><td>20</td></tr><tr><td>Two</td><td>30</td><td>40</td></tr></table>";
  const result = await processPdfDocument({ documentId: "test", fileName: "test.pdf", data: Buffer.from(pdf) }, {
    limits: { maxFileBytes: 100000, maxPages: 2 }, ocrMode: "all_pages",
    ocrProvider: { name: "fixture", async extractPdf() { return { model: "fixture", pages: [{
      pageNumber: 1, markdown: "[table](table)", tables: [{ id: "table", format: "html", content }],
      blocks: [{ type: "table", tableId: "table", confidenceScores: { averageContentConfidenceScore: 0.99 } }],
    }] }; } },
  });
  assert.equal(result.pages[0].tableValidation[0].status, "verified");
  assert.equal(result.reviewStatus, "pending_review");
});

test("supplied PDF and OCR HTML expose numeric and row-label errors", { skip: !process.env.KASIT_REGRESSION_PDF || !process.env.KASIT_REGRESSION_HTML }, async () => {
  const { readFile } = await import("node:fs/promises");
  const { load } = await import("cheerio");
  const { processPdfDocument } = await import("../src/process-document.js");
  const pdf = await readFile(process.env.KASIT_REGRESSION_PDF!);
  const $ = load(await readFile(process.env.KASIT_REGRESSION_HTML!, "utf8"));
  const tables = $("table").toArray().map(table => $.html(table));
  assert.equal(tables.length, 2);
  const result = await processPdfDocument({ documentId: "fixture", fileName: "fixture.pdf", data: pdf }, {
    limits: { maxFileBytes: 2000000, maxPages: 10 },
    ocrMode: "all_pages",
    ocrProvider: {
      name: "fixture",
      async extractPdf() {
        return { model: "fixture", pages: tables.map((content, index) => ({
          pageNumber: index + 1,
          markdown: "[table](table)",
          tables: [{ id: "table", format: "html", content }],
          blocks: [{ type: "table", tableId: "table", confidenceScores: { averageContentConfidenceScore: 0.99 } }],
        })) };
      },
    },
  });
  assert.ok(result.pages.every(page => page.reviewStatus === "pending_review"));
  assert.ok(result.pages[0].tableValidation[0].issues.some(issue => issue.code === "numeric_count_mismatch"));
  assert.ok(result.pages[1].tableValidation[0].issues.some(issue => issue.code === "row_label_mismatch"));
});
test("reads general merged headers without assuming student data", () => {
  const data = tableToData([
    "<table>",
    '<tr><th rowspan="2">البند</th>',
    '<th colspan="2">المبالغ</th></tr>',
    "<tr><th>الفترة أ</th><th>الفترة ب</th></tr>",
    "<tr><td>A</td><td>0</td><td>-12.5</td></tr>",
    "</table>",
  ].join(""));

  const table = {
    tableId: "table-1",
    unitId: "body",
    reference: { kind: "document_body" as const },
    acceptedContentHash: "a".repeat(64),
    format: "html" as const,
    data,
    grid: expandAnalyticsTable(data),
    issues: [],
    reviewStatus: "pending_review" as const,
  };

  const headers = readGeneralHeaders(table, [1, 2]);

  assert.deepEqual(
    headers.columns.map(column => column.labels.map(label => label.text)),
    [["البند"], ["المبالغ", "الفترة أ"], ["المبالغ", "الفترة ب"]],
  );

  assert.equal(headers.columns[2].labels[0].source.columnNumber, 2);
  assert.ok(readGeneralHeaders(table, []).columns.every(
    column => column.labels.length === 0,
  ));
  assert.throws(() => readGeneralHeaders(table, [1, 1]));
  assert.throws(() => readGeneralHeaders(table, [99]));
});

test("reads native merged headers using real worksheet addresses", () => {
  const headers = readGeneralHeaders({
    tableId: "sheet-1:table-1",
    unitId: "sheet-1",
    reference: {
      kind: "worksheet",
      sheetNumber: 1,
      sheetName: "Budget",
    },
    acceptedContentHash: "a".repeat(64),
    format: "structured_cells",
    data: {
      sheetNumber: 1,
      sheetName: "Budget",
      rows: [{
        rowNumber: 3,
        cells: [
          { address: "A3", columnNumber: 1, text: "الفرع" },
          { address: "B3", columnNumber: 2, text: "القيم" },
          {
            address: "C3",
            columnNumber: 3,
            text: "القيم",
            mergeMaster: "B3",
          },
        ],
      }],
    },
    grid: null,
    issues: [],
    reviewStatus: "pending_review",
  }, [3]);

  assert.equal(headers.columns[2].labels[0].text, "القيم");
  assert.equal(headers.columns[2].labels[0].source.cellAddress, "B3");
});
test("validates column roles and binds them to reviewed headers", () => {
  const data = tableToData(
    "<table>" +
    "<tr><th>القسم</th><th>العدد</th></tr>" +
    "<tr><td>0012</td><td>0</td></tr>" +
    "</table>",
  );

  const table = {
    tableId: "table-1",
    unitId: "body",
    reference: { kind: "document_body" as const },
    acceptedContentHash: "a".repeat(64),
    format: "html" as const,
    data,
    grid: expandAnalyticsTable(data),
    issues: [],
    reviewStatus: "pending_review" as const,
  };

  const headerHash = readGeneralHeaders(table, [1]).headerHash;

  const columns = [
    { columnNumber: 1, role: "dimension", key: "department" },
    {
      columnNumber: 2,
      role: "measure",
      metric: "student_count",
      unit: "طالب",
      valueType: "integer",
    },
  ];

  const result = defineAnalyticsColumns(table, [1], {
    headerHash,
    columns,
  });

  assert.equal(result.reviewStatus, "pending_review");
  assert.equal(table.grid[1][0]?.text, "0012");
  assert.equal(table.grid[1][1]?.text, "0");

  assert.throws(() => defineAnalyticsColumns(table, [1], {
    headerHash: "outdated",
    columns,
  }));

  assert.throws(() => defineAnalyticsColumns(table, [1], {
    headerHash,
    columns: columns.slice(0, 1),
  }));

  assert.throws(() => defineAnalyticsColumns(table, [1], {
    headerHash,
    columns: [...columns, columns[0]],
  }));
});
test("parses explicit numeric formats without inventing values", () => {
  const options = {
    valueType: "decimal" as const,
    decimalSeparator: "." as const,
    groupSeparator: "," as const,
  };

  assert.equal(
    parseAnalyticsNumber("0", options).value,
    "0",
  );

  assert.equal(
    parseAnalyticsNumber(" ", options).status,
    "missing",
  );

  assert.equal(
    parseAnalyticsNumber("-1,234.50", options).value,
    "-1234.5",
  );

  assert.equal(
    parseAnalyticsNumber("9007199254740993", options).value,
    "9007199254740993",
  );

  assert.equal(
    parseAnalyticsNumber("١٬٢٣٤٫٥٠", {
      ...options,
      decimalSeparator: "٫",
      groupSeparator: "٬",
    }).value,
    "1234.5",
  );

  assert.equal(
    parseAnalyticsNumber("١٢٫٥٪", {
      valueType: "percentage",
      decimalSeparator: "٫",
      groupSeparator: "٬",
    }).value,
    "12.5",
  );

  for (const text of [
    "0012", "2024/2025", "1,23", "—", "1e3", "12%",
  ]) {
    assert.equal(
      parseAnalyticsNumber(text, options).status,
      "needs_review",
      text,
    );
  }

  assert.equal(
    parseAnalyticsNumber("12.5", {
      ...options,
      valueType: "integer",
    }).status,
    "needs_review",
  );
});
test("distinguishes detail rows from totals and rejects incomplete mapping", () => {
  const data = tableToData(
    "<table>" +
    "<tr><th>البند</th><th>القيمة</th></tr>" +
    "<tr><td>A</td><td>10</td></tr>" +
    "<tr><td>مجموع فرعي</td><td>10</td></tr>" +
    "<tr><td>المجموع النهائي</td><td>10</td></tr>" +
    "</table>",
  );

  const table = {
    tableId: "table-1",
    unitId: "body",
    reference: { kind: "document_body" as const },
    acceptedContentHash: "a".repeat(64),
    format: "html" as const,
    data,
    grid: expandAnalyticsTable(data),
    issues: [],
    reviewStatus: "pending_review" as const,
  };

  const columnInput = {
    headerHash: readGeneralHeaders(table, [1]).headerHash,
    columns: [
      { columnNumber: 1, role: "dimension", key: "item" },
      {
        columnNumber: 2,
        role: "measure",
        metric: "amount",
        unit: "JOD",
        valueType: "decimal",
      },
    ],
  };

  const mappingHash = defineAnalyticsColumns(
    table,
    [1],
    columnInput,
  ).mappingHash;

  const rows = [
    { rowNumber: 2, role: "detail" },
    { rowNumber: 3, role: "subtotal" },
    { rowNumber: 4, role: "grand_total" },
  ];

  const defineRows = (input: unknown) =>
    defineAnalyticsRows(table, [1], columnInput, input);

  const result = defineRows({ mappingHash, rows });

  assert.deepEqual(
    result.rows.map(row => row.role),
    ["detail", "subtotal", "grand_total"],
  );

  assert.equal(result.reviewStatus, "pending_review");

  assert.throws(() => defineRows({
    mappingHash: "outdated",
    rows,
  }));

  assert.throws(() => defineRows({
    mappingHash,
    rows: rows.slice(0, 2),
  }));

  assert.throws(() => defineRows({
    mappingHash,
    rows: [...rows, rows[0]],
  }));

  assert.throws(() => defineRows({
    mappingHash,
    rows: [
      ...rows.slice(0, 2),
      { rowNumber: 4, role: "ignore" },
    ],
  }));
});
test("preserves cell origins and distinguishes zero, blank and missing", () => {
  const data = tableToData(
    "<table>" +
    '<tr><td rowspan="2">A</td><td>0</td><td></td></tr>' +
    "<tr><td>10</td></tr>" +
    "</table>",
  );

  const read = createAnalyticsCellReader({
    tableId: "table-1",
    unitId: "body",
    reference: { kind: "document_body" },
    acceptedContentHash: "a".repeat(64),
    format: "html",
    data,
    grid: expandAnalyticsTable(data),
    issues: [],
    reviewStatus: "pending_review",
  });

  assert.equal(read(1, 2).rawText, "0");
  assert.equal(read(1, 3).rawText, "");
  assert.equal(read(2, 3).rawText, null);

  const merged = read(2, 1);

  assert.equal(merged.rawText, "A");
  assert.equal(merged.isOrigin, false);
  assert.equal(merged.source.rowNumber, 2);
  assert.equal(merged.source.origin?.rowNumber, 1);

  assert.throws(() => read(0, 1));
});

test("retains native Excel values, formulas and number formats", () => {
  const read = createAnalyticsCellReader({
    tableId: "sheet-1:table-1",
    unitId: "sheet-1",
    reference: {
      kind: "worksheet",
      sheetNumber: 1,
      sheetName: "Budget",
    },
    acceptedContentHash: "a".repeat(64),
    format: "structured_cells",
    grid: null,
    issues: [],
    reviewStatus: "pending_review",
    data: {
      sheetNumber: 1,
      sheetName: "Budget",
      rows: [{
        rowNumber: 7,
        cells: [{
          address: "B7",
          columnNumber: 2,
          text: "0.125",
          value: { formula: "1/8", result: 0.125 },
          formula: "1/8",
          numberFormat: "0.0%",
        }],
      }],
    },
  });

  const cell = read(7, 2);

  assert.equal(cell.formula, "1/8");
  assert.equal(cell.numberFormat, "0.0%");
  assert.equal(cell.source.cellAddress, "B7");

  assert.deepEqual(cell.rawValue, {
    formula: "1/8",
    result: 0.125,
  });
});
