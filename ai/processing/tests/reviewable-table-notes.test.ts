import assert from "node:assert/strict";
import test from "node:test";
import { buildNativeTableDraft, groupPdfTextRows, hasCompleteNumericTable } from "../src/extract-pdf.js";
import { processFile } from "../src/process-file.js";
import { createReviewableDocument, contentHash } from "../src/reviewable-document.js";
import { parseReviewableDocument } from "../src/document-schemas.js";
import { acceptDocument } from "../src/accept-document.js";
import { buildIndexDocumentInput } from "../src/build-index-document.js";

function pdfFixture() {
  const stream = "BT /F1 12 Tf 20 200 Td (Review fixture) Tj ET";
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
  return new Uint8Array(Buffer.from(pdf));
}

test("native table suggestions survive as metadata without leaking through approval/export", async () => {
  const result = await processFile({ documentId: "notes-fixture", fileName: "fixture.pdf", data: pdfFixture() }, {
    ocrMode: "native_only",
    limits: { maxFileBytes: 100000, maxPages: 2, maxImagePixels: 100000,
      docx: { maxImages: 5, maxTotalImageBytes: 100000 },
      xlsx: { maxSheets: 5, maxRowsPerSheet: 100, maxColumnsPerSheet: 20, maxCells: 1000 } },
  });
  if (result.kind !== "pdf") throw new Error("Expected PDF.");

  // Review-rendering fixture: synthetic extraction geometry, not OCR output.
  const piece = (text: string, x = 0) => ({ text, x, y: 0, width: 10, height: 10 });
  const page = result.document.pages[0];
  page.nativeTextRows = Array.from({ length: 4 }, (_, index) => ({
    y: 40 - index * 10, items: [piece("البند"), piece("القيمة", 20)],
  }));
  page.nativeTableDrafts = [1, 2].map(number => ({
    tableId: `page-1:table-${number}`, reviewStatus: "pending_review",
    headerRow: number * 2 - 1, lastRow: number * 2,
    columns: [{ header: piece("البند"), parent: piece(`PARENT_ONLY_${number}`) },
      { header: piece("القيمة", 20), parent: null }],
    extraColumns: [],
    rows: [{ y: 0, headingY: null, labels: [], inheritedLabel: piece(`SUGGESTION_ONLY_${number}`),
      values: [[piece("0")], [piece("")]], unresolved: [piece(`SOURCE_TEXT_${number}`, 100)] }],
  }));

  const baseline = parseReviewableDocument(createReviewableDocument(result, "original.pdf"));
  const unit = baseline.units[0];
  assert.doesNotMatch(unit.content, /SUGGESTION_ONLY|PARENT_ONLY|تسمية مقترحة|نص بحاجة لتحديد خانته/);
  assert.equal(unit.regions.length, 6);
  const notes = unit.regions.map(note => {
    assert.ok(note !== null && typeof note === "object");
    return note as Record<string, unknown>;
  });
  const suggestions = notes.filter(note => note.kind === "table_cell_suggestion");
  assert.equal(suggestions.length, 2);
  assert.ok(suggestions.every(note => note.columnNumber === null));
  for (const note of notes) {
    assert.deepEqual(note.reference, { kind: "pdf_page", pageNumber: 1 });
  }
  assert.match(unit.content, /SOURCE_TEXT_1/);
  assert.match(unit.content, /SOURCE_TEXT_2/);
  assert.equal((unit.content.match(/<table\b/g) ?? []).length, 2);

  const accepted = acceptDocument(baseline, [{ documentId: baseline.documentId,
    originalSha256: baseline.source.sha256, unitId: unit.unitId,
    sourceContentHash: unit.sourceContentHash, correctedContent: unit.content,
    reviewerName: "Fixture", reviewedAt: "2026-12-09T00:00:00.000Z" }]);
  const exported = buildIndexDocumentInput({ ...accepted,
    reviewableFile: "reviewable-document.json", reviewableSha256: contentHash(JSON.stringify(baseline)),
    reviewRequestFile: "review-request.json" });
  assert.doesNotMatch(exported.sections[0].text, /SUGGESTION_ONLY|PARENT_ONLY/);
  assert.match(exported.sections[0].text, /SOURCE_TEXT_1/);
  assert.match(exported.sections[0].text, /"text":"0"/);
  assert.match(exported.sections[0].text, /"text":""/);
  assert.equal(exported.sections[0].location, "صفحة 1");
});

test("a complete numeric table keeps offset headings in their own rows", async () => {
  const result = await processFile({ documentId: "labels", fileName: "table.pdf", data: pdfFixture() }, {
    ocrMode: "native_only",
    limits: { maxFileBytes: 100000, maxPages: 2, maxImagePixels: 100000,
      docx: { maxImages: 5, maxTotalImageBytes: 100000 },
      xlsx: { maxSheets: 5, maxRowsPerSheet: 100, maxColumnsPerSheet: 20, maxCells: 1000 } },
  });
  if (result.kind !== "pdf") throw new Error("Expected PDF.");
  const piece = (text: string, x: number, y: number) => ({ text, x, y, width: 15, height: 10 });
  const cells = (y: number) => [0, 25, 50, 75, 100].map((x, i) =>
    piece(y === 100 ? `س ${i+1}` : String(i), x, y));
  const items = [...cells(100), piece("القسم", 152, 90), ...cells(80), piece("برنامج", 150, 80),
    ...cells(70), piece("مجموع القسم", 162, 60), ...cells(50), ...cells(40)];
  assert.equal(hasCompleteNumericTable(items), true);
  assert.equal(hasCompleteNumericTable(items.slice(0, -1)), false);
  assert.equal(hasCompleteNumericTable([piece("خ ط ة الب ر ن ام ج", 0, 120), ...items]), false);
  const page = result.document.pages[0];
  page.nativeTextRows = groupPdfTextRows(items);
  page.nativeTableDrafts = [{ tableId: "page-1:table-1", reviewStatus: "pending_review",
    ...buildNativeTableDraft(page.nativeTextRows, {headerRow: 1, lastRow: 7}) }];
  const unit = createReviewableDocument(result, "table.pdf").units[0];
  assert.match(unit.content, /<td>مجموع القسم<\/td><\/tr><tr><td>0<\/td>/);
  assert.doesNotMatch(unit.content, /<p>مجموع القسم/);
});
