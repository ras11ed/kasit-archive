import assert from "node:assert/strict";
import test from "node:test";
import { contentHash, type ReviewableUnit } from "../src/reviewable-document.js";
import { readReviewTables, editReviewTableStructure } from "../src/review-table-cells.js";
import { validateReviewedTables } from "../src/validate-reviewed-tables.js";

function unit(content: string): ReviewableUnit {
  return { unitId: "page-3", reference: { kind: "pdf_page", pageNumber: 3 }, contentFormat: "markdown",
    content, sourceContentHash: contentHash(content), reviewStatus: "pending_review", reviewFile: "page-3-review.md",
    score: null, reasons: ["human_review_required"], regions: [] };
}
function replace(source: ReviewableUnit, columns: string[][], headerRowCount = 2) {
  const view = readReviewTables(source);
  return editReviewTableStructure(source, source.content, { expectedDraftHash: view.draftHash,
    tableId: view.tables[0].tableId, operation: { kind: "replace_headers", headerRowCount, columns } });
}

test("repairing gender/year headers preserves data rows and other tables byte for byte", () => {
  const headers = '<tr><th rowspan="2">التخصص / الجنس</th><th colspan="2">البرنامج</th><th rowspan="2">مج</th></tr><tr><th>س 1</th><th>س 2</th></tr>';
  const body = '<tr data-source="keep"><td>قسم أ</td><td>ذكور</td><td>150</td><td>455</td></tr>\r\n' +
    '<tr><td></td><td>إناث</td><td>0</td><td></td></tr>';
  const other = '<table><tr><td>جدول آخر</td><td>003</td></tr></table>';
  const source = unit(`مقدمة\r\n\r\n<table dir="rtl"><caption>مثال</caption>${headers}${body}</table>\r\n\r\n${other}\r\n\r\nخاتمة`);
  const view = readReviewTables(source);
  assert.equal(view.tables[0].headerReview.headerRowCount, 2);
  assert.deepEqual(view.tables[0].headerReview.columns[1].samples, ["ذكور", "إناث"]);
  assert.deepEqual(view.tables[0].headerReview.columns[2].samples, ["150", "0"]);
  const draft = replace(source, [["التخصص"], ["الجنس"], ["البرنامج", "س 1"], ["مج"]]);
  assert.ok(draft.includes(body));
  assert.ok(draft.endsWith(`</table>\r\n\r\n${other}\r\n\r\nخاتمة`));
  const updated = readReviewTables(source, draft).tables[0];
  assert.equal(updated.grid![0][1]!.text, "الجنس");
  assert.equal(updated.grid![0][1]!.rowSpan, 2);
  assert.equal(updated.grid![1][2]!.text, "س 1");
  assert.deepEqual(updated.reference, source.reference);
  assert.equal(source.content.includes(headers), true);
});

test("unchanged header plans preserve original markup and independent repeated groups", () => {
  const source = unit('<table><tr><th colspan="2">G</th><th colspan="2">G</th></tr><tr><th>a</th><th>b</th><th>c</th><th>d</th></tr><tr><td>1</td><td>2</td><td>3</td><td>0</td></tr></table>');
  const paths = readReviewTables(source).tables[0].headerReview.columns.map(column => column.labels);
  assert.equal(replace(source, paths), source.content);
  paths[0] = ["G", "z"];
  const grid = readReviewTables(source, replace(source, paths)).tables[0].grid!;
  assert.equal(grid[0][0]!.columnSpan, 2);
  assert.equal(grid[0][2]!.isOrigin, true);
  assert.equal(grid[0][2]!.columnSpan, 2);
});

test("explicit adjacent groups are rebuilt automatically without numeric conversion", () => {
  const source = unit('<table><tr><th colspan="3">Old</th></tr><tr><th>A</th><th>B</th><th>C</th></tr><tr><td>001</td><td>0</td><td></td></tr></table>');
  const draft = replace(source, [["New", "First"], ["New", "Second"], ["Separate"]]);
  const grid = readReviewTables(source, draft).tables[0].grid!;
  assert.equal(grid[0][0]!.columnSpan, 2);
  assert.equal(grid[0][2]!.rowSpan, 2);
  assert.deepEqual(grid[2].map(cell => cell!.text), ["001", "0", ""]);
});

test("rejects body-row replacement, wrong widths and explicitly linked headers", () => {
  const source = unit('<table><tr><th>A</th><th>B</th></tr><tr><th>a</th><th>b</th></tr><tr><td>0</td><td></td></tr></table>');
  assert.throws(() => replace(source, [["X"], ["Y"]], 3), /identified header/);
  assert.throws(() => replace(source, [["X"]]), /identified header/);
  const linked = unit('<table><tr><th id="a">A</th><th>B</th></tr><tr><th>a</th><th>b</th></tr><tr><td headers="a">0</td><td></td></tr></table>');
  assert.throws(() => replace(linked, [["X"], ["Y"]]), /header references/);
  const headerOnly = unit('<table><tr><th>A</th><th>B</th></tr></table>');
  assert.throws(() => replace(headerOnly, [["X"], ["Y"]], 1), /identified header/);
});

test("single-column previews retain zero and empty sample values", () => {
  const source = unit('<table><tr><th>A</th></tr><tr><td>0</td></tr><tr><td></td></tr></table>');
  assert.deepEqual(readReviewTables(source).tables[0].headerReview.columns[0].samples, ["0", ""]);
});

test("supports three header levels without a report-specific column count", () => {
  const source = unit('<table><tr><th>X</th><th>Y</th><th>Z</th></tr>' +
    '<tr><th>x</th><th>y</th><th>z</th></tr><tr><th>i</th><th>j</th><th>k</th></tr>' +
    '<tr><td>001</td><td>0</td><td></td></tr></table>');
  const draft = replace(source, [["Top", "Middle", "A"], ["Top", "Middle", "B"], ["Independent"]], 3);
  const grid = readReviewTables(source, draft).tables[0].grid!;
  assert.equal(grid[0][0]!.columnSpan, 2);
  assert.equal(grid[1][0]!.columnSpan, 2);
  assert.equal(grid[0][2]!.rowSpan, 3);
  assert.deepEqual(grid[3].map(cell => cell!.text), ["001", "0", ""]);
});

test("continued-page header gaps keep the header editor available without changing data", () => {
  const body = '<tr><td>صنف أ</td><td>0</td><td></td></tr><tr><td>صنف ب</td></tr>';
  const source = unit('<table><tr><th>العنوان الأول</th><th>العنوان الثاني</th></tr>' + body + '</table>');
  const view = readReviewTables(source).tables[0];
  assert.equal(view.editable, true);
  assert.equal(view.headerReview.headerRowCount, 1);
  assert.deepEqual(view.headerReview.issues, []);
  assert.deepEqual(view.headerReview.warnings, ["missing_header_cells"]);
  assert.deepEqual(view.issues, ["uncovered_cell"]);
  assert.throws(() => replace(source, view.headerReview.columns.map(column => column.labels), 1), /Missing headers need explicit/);
  const draft = replace(source, [["العنوان الأول"], ["العنوان الثاني"], ["عنوان راجعه المستخدم"]], 1);
  assert.ok(draft.endsWith(body + '</table>'));
  assert.deepEqual(readReviewTables(source, draft).tables[0].headerReview.warnings, []);
  assert.deepEqual(readReviewTables(source, draft).tables[0].issues, ["uncovered_cell"]);
  assert.throws(() => validateReviewedTables(source, draft), /Missing cells/);
});
