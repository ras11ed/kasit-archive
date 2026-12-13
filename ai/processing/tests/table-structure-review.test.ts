import assert from "node:assert/strict";
import test from "node:test";
import { contentHash, type ReviewableUnit, type ReviewableDocument } from "../src/reviewable-document.js";
import { editReviewTableStructure, readReviewTables, type TableStructureEdit } from "../src/review-table-cells.js";
import { validateReviewedTables } from "../src/validate-reviewed-tables.js";
import { acceptDocument, rebuildAcceptedDocumentForVerification } from "../src/accept-document.js";
import { buildIndexDocumentInput } from "../src/build-index-document.js";

function unit(content: string): ReviewableUnit {
  return { unitId: "page-7", reference: { kind: "pdf_page", pageNumber: 7 },
    contentFormat: "markdown", content, sourceContentHash: contentHash(content),
    reviewStatus: "pending_review", reviewFile: "page-7-review.md", score: null,
    reasons: ["human_review_required"], regions: [{ kind: "table_cell_suggestion", proposedValue: "UNAPPLIED" }] };
}
function change(source: ReviewableUnit, content: string, operation: TableStructureEdit["operation"]) {
  const view = readReviewTables(source, content);
  return editReviewTableStructure(source, content, { expectedDraftHash: view.draftHash,
    tableId: view.tables[0].tableId, operation });
}
const values = (source: ReviewableUnit, content: string) => readReviewTables(source, content).tables[0].grid!
  .map(row => row.map(cell => cell?.text ?? null));

test("row and column insertion/deletion preserve Arabic text, zero, blanks and other tables", () => {
  const table = '<table dir="rtl"><caption>بيانات</caption><tr><th scope="col">الاسم</th><th>القيمة</th></tr>' +
    '<tr><td data-id="keep">صنف</td><td><b>0</b></td></tr><tr><td>آخر</td><td></td></tr></table>';
  const second = '<table dir="rtl"><tr><td>ثانٍ</td><td>003</td></tr></table>';
  const source = unit(`مقدمة\r\n\r\n${table}\r\n\r\n${second}\r\n\r\nخاتمة`);
  let draft = change(source, source.content, { kind: "insert_row", rowNumber: 2 });
  assert.deepEqual(values(source, draft)[1], ["", ""]);
  draft = change(source, draft, { kind: "insert_column", columnNumber: 2 });
  assert.deepEqual(values(source, draft)[2], ["صنف", "", "0"]);
  draft = change(source, draft, { kind: "delete_column", columnNumber: 2 });
  draft = change(source, draft, { kind: "delete_row", rowNumber: 2 });
  assert.deepEqual(values(source, draft), [["الاسم", "القيمة"], ["صنف", "0"], ["آخر", ""]]);
  assert.match(draft, /<b>0<\/b>/);
  assert.match(draft, /data-id="keep"/);
  assert.match(draft, /scope="col"/);
  assert.ok(draft.startsWith("مقدمة\r\n\r\n"));
  assert.ok(draft.endsWith(`\r\n\r\n${second}\r\n\r\nخاتمة`));
  assert.deepEqual(readReviewTables(source, draft).tables[0].reference, source.reference);
  assert.equal(source.content, `مقدمة\r\n\r\n${table}\r\n\r\n${second}\r\n\r\nخاتمة`);
});

test("insertion through a merge extends coverage; deleting its origin retains the value", () => {
  const source = unit('<table><tr><th rowspan="2">الفئة</th><th>أ</th></tr><tr><th>ب</th></tr></table>');
  let draft = change(source, source.content, { kind: "insert_row", rowNumber: 2 });
  assert.equal(readReviewTables(source, draft).tables[0].grid![0][0]!.rowSpan, 3);
  draft = change(source, draft, { kind: "delete_row", rowNumber: 1 });
  assert.equal(readReviewTables(source, draft).tables[0].grid![0][0]!.rowSpan, 2);
  assert.equal(values(source, draft)[0][0], "الفئة");
  const horizontal = unit('<table><tr><th colspan="2">العنوان</th><th>ب</th></tr></table>');
  let wide = change(horizontal, horizontal.content, { kind: "insert_column", columnNumber: 2 });
  assert.equal(readReviewTables(horizontal, wide).tables[0].grid![0][0]!.columnSpan, 3);
  wide = change(horizontal, wide, { kind: "delete_column", columnNumber: 1 });
  assert.equal(values(horizontal, wide)[0][0], "العنوان");
  assert.equal(readReviewTables(horizontal, wide).tables[0].grid![0][0]!.columnSpan, 2);
});

test("merge uses explicitly supplied text; splitting never duplicates the value", () => {
  const source = unit('<table dir="rtl"><tr><th>أ</th><th>ب</th></tr><tr><td>0</td><td></td></tr></table>');
  let draft = change(source, source.content, { kind: "merge", rowNumber: 1, columnNumber: 1,
    endRowNumber: 1, endColumnNumber: 2, text: "عنوان <مراجع>" });
  assert.equal(readReviewTables(source, draft).tables[0].grid![0][0]!.columnSpan, 2);
  assert.equal(readReviewTables(source, draft).tables[0].grid![0][0]!.isHeader, true);
  assert.match(draft, /&lt;مراجع&gt;/);
  draft = change(source, draft, { kind: "split", rowNumber: 1, columnNumber: 1 });
  assert.deepEqual(values(source, draft)[0], ["عنوان <مراجع>", ""]);
  assert.deepEqual(values(source, draft)[1], ["0", ""]);
  draft = change(source, draft, { kind: "set_header", rowNumber: 2, columnNumber: 1, isHeader: true });
  assert.equal(readReviewTables(source, draft).tables[0].grid![1][0]!.isHeader, true);
  assert.throws(() => change(source, source.content, { kind: "merge", rowNumber: 1, columnNumber: 1,
    endRowNumber: 1, endColumnNumber: 2 } as TableStructureEdit["operation"]));
});

test("combined row and column spans retain one origin through axis changes", () => {
  const source = unit('<table><tr><th rowspan="2" colspan="2">A</th><th>B</th></tr>' +
    '<tr><td>C</td></tr><tr><td>D</td><td>E</td><td>0</td></tr></table>');
  let draft = change(source, source.content, { kind: "insert_row", rowNumber: 2 });
  draft = change(source, draft, { kind: "insert_column", columnNumber: 2 });
  const anchor = readReviewTables(source, draft).tables[0].grid![0][0]!;
  assert.equal(anchor.rowSpan, 3);
  assert.equal(anchor.columnSpan, 3);
  draft = change(source, draft, { kind: "delete_row", rowNumber: 1 });
  draft = change(source, draft, { kind: "delete_column", columnNumber: 1 });
  assert.deepEqual(values(source, draft), [["A", "A", ""], ["A", "A", "C"], ["", "E", "0"]]);
  assert.equal(readReviewTables(source, draft).tables[0].grid!.flat().filter(cell => cell?.isOrigin && cell.text === "A").length, 1);
  validateReviewedTables(source, draft);
});

test("missing cells are repaired explicitly and approval checks the repaired draft", () => {
  const source = unit('<table><tr><th>أ</th><th>ب</th><th>ج</th></tr><tr><td>صنف</td></tr></table>');
  assert.equal(readReviewTables(source).tables[0].editable, true);
  assert.throws(() => validateReviewedTables(source, source.content), /Missing cells/);
  assert.throws(() => change(source, source.content, { kind: "fill_cell", rowNumber: 2, columnNumber: 3, text: "0" }), /positions/);
  let draft = change(source, source.content, { kind: "fill_cell", rowNumber: 2, columnNumber: 2, text: "0" });
  assert.throws(() => validateReviewedTables(source, draft), /Missing cells/);
  draft = change(source, draft, { kind: "fill_cell", rowNumber: 2, columnNumber: 3, text: "" });
  validateReviewedTables(source, draft);
  const document: ReviewableDocument = { schemaVersion: 1, documentId: "fixture", fileKind: "pdf",
    source: { fileName: "fixture.pdf", mimeType: "application/pdf", sizeBytes: 6,
      sha256: contentHash("source"), storedFile: "original.pdf" },
    policyVersion: "ocr-human-review-v3", threshold: 0.9, score: null,
    reviewStatus: "pending_review", coverage: null, units: [source] };
  const approve = (correctedContent: string) => acceptDocument(document, [{ documentId: document.documentId,
    originalSha256: document.source.sha256, unitId: source.unitId, sourceContentHash: source.sourceContentHash,
    correctedContent, reviewerName: "Fixture", reviewedAt: "2026-12-09T00:00:00.000Z" }]);
  assert.throws(() => approve(source.content), /Table review required/);
  const oldReviews = [{ documentId: document.documentId, originalSha256: document.source.sha256,
    unitId: source.unitId, sourceContentHash: source.sourceContentHash, correctedContent: source.content,
    reviewerName: "Legacy fixture", reviewedAt: "2026-12-01T00:00:00.000Z" }];
  assert.equal(rebuildAcceptedDocumentForVerification(document, oldReviews).units[0].content, source.content);
  const accepted = approve(draft);
  const output = buildIndexDocumentInput({ ...accepted, reviewableFile: "reviewable-document.json",
    reviewableSha256: contentHash(JSON.stringify(document)), reviewRequestFile: "review-request.json" });
  assert.equal(output.sections[0].location, "صفحة 7");
  assert.match(output.sections[0].text, /"text":"0"/);
  assert.match(output.sections[0].text, /"text":""/);
  assert.doesNotMatch(output.sections[0].text, /UNAPPLIED/);
});

test("rejects stale, destructive last-axis, crossing and unsupported operations", () => {
  const source = unit('<table><tr><td rowspan="2">A</td><td>B</td></tr><tr><td>C</td></tr></table>');
  assert.throws(() => editReviewTableStructure(source, source.content, { expectedDraftHash: "stale",
    tableId: "page-7:table-1", operation: { kind: "delete_row", rowNumber: 1 } }), /Draft changed/);
  assert.throws(() => change(source, source.content, { kind: "merge", rowNumber: 1, columnNumber: 1,
    endRowNumber: 1, endColumnNumber: 2, text: "X" }), /Split intersecting/);
  const single = unit('<table><tr><td>0</td></tr></table>');
  assert.throws(() => change(single, single.content, { kind: "delete_row", rowNumber: 1 }), /bounds/);
  assert.throws(() => change(single, single.content, { kind: "delete_column", columnNumber: 1 }), /bounds/);
  const grouped = unit('<table><thead><tr><th>A</th></tr></thead><tbody><tr><td>B</td></tr></tbody></table>');
  assert.throws(() => change(grouped, grouped.content, { kind: "merge", rowNumber: 1, columnNumber: 1,
    endRowNumber: 2, endColumnNumber: 1, text: "X" }), /row groups/);
  assert.throws(() => validateReviewedTables(source, '<table><tr><td>A<td>B</tr></table>'), /Explicit cell/);
  assert.throws(() => validateReviewedTables(source, '| A | B |\n|---|---|\n| 1 | 2 | 3 |'), /Markdown columns/);
  validateReviewedTables(source, '<table><tr><td><table><tr><td>0</td></tr></table></td></tr></table>');
  const linked = unit('<table><tr><th id="head">A</th><th>B</th></tr><tr><td>1</td><td headers="head">2</td></tr></table>');
  assert.throws(() => change(linked, linked.content, { kind: "delete_column", columnNumber: 1 }), /Header references/);
  assert.throws(() => change(linked, linked.content, { kind: "set_header", rowNumber: 1, columnNumber: 1, isHeader: false }), /Header references/);
  validateReviewedTables(linked, linked.content);
});
