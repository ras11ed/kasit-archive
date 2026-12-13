import assert from "node:assert/strict";
import test from "node:test";
import { acceptDocument } from "../src/accept-document.js";
import { buildIndexDocumentInput } from "../src/build-index-document.js";
import { editReviewTableCell, readReviewTables } from "../src/review-table-cells.js";
import {
  contentHash,
  type ReviewableDocument,
  type ReviewableUnit,
} from "../src/reviewable-document.js";

function unit(content: string, format: "html" | "markdown" = "markdown"): ReviewableUnit {
  return {
    unitId: "page-7", reference: { kind: "pdf_page", pageNumber: 7 },
    contentFormat: format, content, sourceContentHash: contentHash(content),
    reviewStatus: "pending_review", reviewFile: "page-7-review.md", score: null,
    reasons: ["human_review_required"],
    regions: [{ kind: "table_cell_suggestion", proposedValue: "UNAPPLIED" }],
  };
}

function edit(source: ReviewableUnit, content: string, row: number, column: number, text: string) {
  const view = readReviewTables(source, content);
  return editReviewTableCell(source, content, {
    expectedDraftHash: view.draftHash, tableId: view.tables[0].tableId,
    rowNumber: row, columnNumber: column, text,
  });
}

test("changes one Arabic cell while preserving the rest of the page byte for byte", () => {
  const first = '<table dir="rtl"><tr><th>البند</th><th>القيمة</th></tr>' +
    '<tr><td data-note="keep">صنف أ</td><td>0</td></tr></table>';
  const second = '<table dir="rtl"><tr><td>جدول ثانٍ</td><td></td></tr></table>';
  const source = unit(`مقدمة\n\n${first}\n\nفاصل\n\n${second}\n\nخاتمة`);
  const snapshot = structuredClone(source);
  const view = readReviewTables(source);
  assert.equal(view.tables.length, 2);
  assert.equal(view.tables[0].direction, "rtl");
  assert.deepEqual(view.tables[0].reference, { kind: "pdf_page", pageNumber: 7 });
  assert.equal(view.tables[0].grid![1][1]!.text, "0");
  assert.equal(view.tables[1].grid![0][1]!.text, "");
  const updated = edit(source, source.content, 2, 2, "12");
  assert.equal(updated, source.content.replace("<td>0</td>", "<td>12</td>"));
  assert.deepEqual(source, snapshot);
  assert.equal(readReviewTables(source, updated).tables[1].grid![0][1]!.text, "");
});

test("preserves merged headers and edits their logical origin only", () => {
  const source = unit('<table dir="rtl"><tr><th rowspan="2">الفئة</th>' +
    '<th colspan="2">القيم</th></tr><tr><th>أ</th><th>ب</th></tr>' +
    '<tr><td>صنف</td><td></td><td>0</td></tr></table>');
  const view = readReviewTables(source);
  assert.equal(view.tables[0].editable, true);
  assert.equal(view.tables[0].grid![1][1]!.sourceColumnNumber, 2);
  assert.equal(edit(source, source.content, 2, 2, "ج"), source.content.replace("<th>أ</th>", "<th>ج</th>"));
  assert.throws(() => edit(source, source.content, 2, 1, "wrong"), /origin cell/);
  assert.throws(() => edit(source, source.content, 1, 3, "wrong"), /origin cell/);
  assert.equal(edit(source, source.content, 1, 2, "قيم جديدة"),
    source.content.replace('colspan="2">القيم', 'colspan="2">قيم جديدة'));
});

test("rejects stale drafts, unknown tables and changed baselines", () => {
  const source = unit("<table><tr><td>0</td></tr></table>");
  const view = readReviewTables(source);
  const patch = { expectedDraftHash: view.draftHash, tableId: view.tables[0].tableId,
    rowNumber: 1, columnNumber: 1, text: "1" };
  const updated = editReviewTableCell(source, source.content, patch);
  assert.throws(() => editReviewTableCell(source, updated, patch), /Draft changed/);
  assert.throws(() => editReviewTableCell(source, source.content, { ...patch, tableId: "other" }), /Unknown/);
  assert.throws(() => readReviewTables({ ...source, content: updated }), /baseline changed/);
  assert.throws(() => editReviewTableCell(source, source.content, { ...patch, rowNumber: 0 }), /Invalid/);
  assert.throws(() => edit({ ...source, reviewStatus: "auto_accepted" }, source.content, 1, 1, "2"), /structural review/);
});

test("flags ambiguous, nested and implicit cells without modifying them", () => {
  for (const html of [
    '<table><tr><td>A</td><td rowspan="2">B</td></tr><tr><td colspan="2">C</td></tr></table>',
    '<table><tr><td>A<table><tr><td>B</td></tr></table></td></tr></table>',
    '<table><tr><td>A<td>B</tr></table>',
  ]) {
    const source = unit(html);
    const table = readReviewTables(source).tables[0];
    assert.equal(table.editable, false);
    assert.ok(table.issues.length > 0);
    assert.throws(() => edit(source, source.content, 1, 1, "guess"), /structural review/);
    assert.equal(source.content, html);
  }
});

test("a gap elsewhere does not disable editing a known cell or invent missing values", () => {
  const source = unit('<table><tr><th>A</th><th>B</th></tr><tr><td>0</td></tr></table>');
  const table = readReviewTables(source).tables[0];
  assert.equal(table.editable, true);
  assert.deepEqual(table.issues, ["uncovered_cell"]);
  assert.equal(edit(source, source.content, 2, 1, "12"), source.content.replace("<td>0</td>", "<td>12</td>"));
  assert.throws(() => edit(source, source.content, 2, 2, "0"), /origin cell/);
  assert.equal(source.content.includes("<td>0</td>"), true);
});

test("ignores table examples in Markdown code and escapes edited text", () => {
  const example = '<table><tr><td>example</td></tr></table>';
  const actual = '<table><tr><td>actual</td></tr></table>';
  const source = unit(`\`\`\`html\n${example}\n\`\`\`\n\n${actual}`);
  assert.equal(readReviewTables(source).tables.length, 1);
  assert.equal(edit(source, source.content, 1, 1, "<x>&\nسطر"),
    source.content.replace("<td>actual</td>", "<td>&lt;x&gt;&amp;<br>سطر</td>"));
});

test("preserves Windows line endings and Unicode outside the edited cell", () => {
  const source = unit('مقدمة 😀\r\n\r\n<table dir="rtl">\r\n<tr><td>أ</td><td>0</td></tr>\r\n</table>\r\n\r\nخاتمة');
  assert.equal(edit(source, source.content, 1, 2, "9"),
    source.content.replace("<td>0</td>", "<td>9</td>"));
});

test("approval exports the edited draft without applying suggestions or changing the other table", () => {
  const source = unit('<table><tr><th>البند</th><th>القيمة</th></tr>' +
    '<tr><td>أ</td><td>0</td></tr></table>\n\n' +
    '<table><tr><td>ثانٍ</td><td>003</td></tr></table>');
  const document: ReviewableDocument = {
    schemaVersion: 1, documentId: "fixture", fileKind: "pdf",
    source: { fileName: "fixture.pdf", mimeType: "application/pdf", sizeBytes: 6,
      sha256: contentHash("source"), storedFile: "original.pdf" },
    policyVersion: "ocr-human-review-v3", threshold: 0.9, score: null,
    reviewStatus: "pending_review", coverage: null, units: [source],
  };
  const draft = edit(source, source.content, 2, 2, "12");
  const accepted = acceptDocument(document, [{ documentId: document.documentId,
    originalSha256: document.source.sha256, unitId: source.unitId,
    sourceContentHash: source.sourceContentHash, correctedContent: draft,
    reviewerName: "Fixture", reviewedAt: "2026-12-09T00:00:00.000Z" }]);
  assert.equal(accepted.units[0].content, source.content.replace("<td>0</td>", "<td>12</td>"));
  const exported = buildIndexDocumentInput({ ...accepted,
    reviewableFile: "reviewable-document.json", reviewableSha256: contentHash(JSON.stringify(document)),
    reviewRequestFile: "review-request.json" });
  assert.equal(exported.sections[0].location, "صفحة 7");
  assert.match(exported.sections[0].text, /"text":"12"/);
  assert.match(exported.sections[0].text, /"text":"003"/);
  assert.doesNotMatch(exported.sections[0].text, /UNAPPLIED/);
});
