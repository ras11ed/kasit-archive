import test from "node:test";
import assert from "node:assert/strict";
import { visualReview } from "../src/visual-review.js";
import {
  contentHash,
  type ReviewableDocument,
  type ReviewableUnit,
} from "../src/reviewable-document.js";
import { acceptDocument } from "../src/accept-document.js";
import { buildIndexDocumentInput } from "../src/build-index-document.js";
import { buildGeneralAnalyticsDraft } from "../src/analytics-facts.js";

const first =
  '<table dir="rtl"><tr><th rowspan="2">القسم</th><th colspan="2">العدد</th></tr><tr><th>أ</th><th>ب</th></tr><tr><td>ذكاء</td><td>012</td></tr></table>';
const second = "<table><tr><td>س</td><td>003</td></tr></table>";
const content = ["مقدمة", first, "وسط", second, "خاتمة"].join("\r\n\r\n");
const unit: ReviewableUnit = {
  unitId: "page-3",
  reference: { kind: "pdf_page", pageNumber: 3 },
  reviewStatus: "pending_review",
  contentFormat: "markdown",
  sourceContentHash: contentHash(content),
  content,
  score: null,
  reasons: [],
  regions: [
    {
      kind: "table_cell_suggestion",
      proposedValue: "UNAPPLIED",
      columnNumber: null,
    },
  ],
  reviewFile: "page-3-review.md",
};
const tableId = "page-3:table-1";
const run = (s: string, action: object) =>
  visualReview(unit, s, contentHash(s), action);
const repair = {
  kind: "structure",
  tableId,
  operation: { kind: "fill_cell", rowNumber: 3, columnNumber: 3, text: "0" },
};
const doc: ReviewableDocument = {
  schemaVersion: 1,
  documentId: "fixture",
  fileKind: "pdf",
  source: {
    fileName: "test.pdf",
    mimeType: "application/pdf",
    sizeBytes: 6,
    sha256: contentHash("source"),
    storedFile: "original.pdf",
  },
  policyVersion: "ocr-human-review-v3",
  threshold: 0.9,
  score: null,
  reviewStatus: "pending_review",
  coverage: null,
  units: [unit],
};
function approve(correctedContent: string) {
  const accepted = acceptDocument(doc, [
    {
      documentId: "fixture",
      originalSha256: doc.source.sha256,
      unitId: unit.unitId,
      sourceContentHash: unit.sourceContentHash,
      correctedContent,
      reviewerName: "Tester",
      reviewedAt: "2026-12-09T00:00:00.000Z",
    },
  ]);
  return {
    ...accepted,
    reviewableFile: "reviewable-document.json",
    reviewableSha256: contentHash(JSON.stringify(doc)),
    reviewRequestFile: "review-request.json",
  };
}
test("visual edits survive approval, indexing and analytics while preserving provenance", () => {
  const view = run(content, { kind: "read" });
  assert.equal(view.tables.length, 2);
  assert.equal(view.tables[0].headerReview.headerRowCount, 2);
  assert.equal(view.tables[0].grid![2][2], null);
  assert.equal(view.notes[0].columnNumber, null);
  assert.ok(view.issue);
  assert.throws(() => approve(content));
  const fixed = run(content, repair);
  assert.equal(fixed.issue, "");
  assert.throws(
    () => visualReview(unit, fixed.content, view.draftHash, repair),
    /changed/,
  );
  const renamed = run(fixed.content, {
    kind: "structure",
    tableId,
    operation: {
      kind: "replace_headers",
      headerRowCount: 2,
      columns: [["القسم"], ["العدد", "طلاب"], ["العدد", "طالبات"]],
    },
  });
  const edited = run(renamed.content, {
    kind: "cell",
    tableId,
    rowNumber: 3,
    columnNumber: 2,
    text: "٠١٢",
  });
  assert.equal(edited.tables[0].grid![2][1]!.text, "٠١٢");
  const accepted = approve(edited.content);
  assert.equal(accepted.units[0].content, edited.content);
  const sections = buildIndexDocumentInput(accepted).sections;
  assert.match(JSON.stringify(sections), /٠١٢/);
  assert.doesNotMatch(JSON.stringify(sections), /UNAPPLIED/);
  const tables = buildGeneralAnalyticsDraft(accepted).tables;
  assert.deepEqual(tables[0].reference, unit.reference);
  assert.equal(tables[0].grid![2][2]!.text, "0");
  assert.equal(tables[1].grid![0][1]!.text, "003");
  assert.equal(unit.content, content);
});
test("reset restores only selected table, including with independent text and table changes", () => {
  const fixed = run(content, repair);
  assert.deepEqual(fixed.runs, ["مقدمة", "وسط", "خاتمة"]);
  const text = run(fixed.content, { kind: "text", index: 1, text: "معدّل" });
  const other = run(text.content, {
    kind: "cell",
    tableId: "page-3:table-2",
    rowNumber: 1,
    columnNumber: 2,
    text: "007",
  });
  const reset = run(other.content, { kind: "reset", tableId });
  assert.equal(
    reset.content,
    content.replace("وسط", "معدّل").replace("003", "007"),
  );
  assert.throws(() =>
    visualReview(
      { ...unit, reviewStatus: "auto_accepted" },
      content,
      contentHash(content),
      repair,
    ),
  );
});
test("html runs and explicit text are kept outside tables", () => {
  const source = "<p>Title &amp; name</p>" + second + "<p>End</p>";
  const view = visualReview(
    {
      ...unit,
      content: source,
      contentFormat: "html",
      sourceContentHash: contentHash(source),
    },
    source,
    contentHash(source),
    { kind: "text", index: 0, text: "A < B" },
  );
  assert.equal(view.content, "<p>A &lt; B</p>" + second + "<p>End</p>");
});
