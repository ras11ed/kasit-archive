import assert from "node:assert/strict";
import test from "node:test";
import type { AcceptedDocument, AcceptedUnit } from "../src/accept-document.js";
import { buildIndexDocumentInput } from "../src/build-index-document.js";
import { extractContentBlocks } from "../src/extract-content-blocks.js";
import { contentHash, type ContentReference } from "../src/reviewable-document.js";

// Conversion fixtures only. File integrity and review completion are tested
// through the actual processing/export path in index-document.test.ts.
function unit(
  unitId: string,
  reference: ContentReference,
  contentFormat: AcceptedUnit["contentFormat"],
  content: string,
): AcceptedUnit {
  return {
    unitId,
    reference,
    contentFormat,
    content,
    sourceContentHash: contentHash(content),
    acceptedContentHash: contentHash(content),
    sourceScore: null,
    approval: {
      method: "human",
      reviewerName: "Conversion test reviewer",
      reviewedAt: "2026-11-03T00:00:00.000Z",
    },
  };
}

function document(fileKind: AcceptedDocument["fileKind"], units: AcceptedUnit[]) {
  return {
    schemaVersion: 1,
    documentId: "handoff-test",
    fileKind,
    source: {
      fileName: `record.${fileKind}`,
      mimeType: "application/octet-stream",
      sizeBytes: 6,
      sha256: contentHash("source"),
      storedFile: "original.bin",
    },
    coverage: null,
    status: "accepted",
    acceptedAt: "2026-11-03T00:00:00.000Z",
    units,
    reviewableFile: "reviewable-document.json",
    reviewableSha256: contentHash("baseline"),
    reviewRequestFile: "review-request.json",
  };
}

test("exports every PDF page without character-based rechunking", () => {
  const longText = "النص العربي النهائي المعتمد. ".repeat(100);
  const input = buildIndexDocumentInput(document("pdf", [
    unit("page-1", { kind: "pdf_page", pageNumber: 1 }, "markdown", longText),
    unit("page-6", { kind: "pdf_page", pageNumber: 6 }, "markdown", "Cassandra page six"),
  ]));

  assert.equal(input.sections.length, 2);
  assert.equal(input.sections[0].location, "صفحة 1");
  assert.equal(input.sections[0].text, longText.trim());
  assert.equal(input.sections[1].location, "صفحة 6");
  assert.equal(input.sections[1].text, "Cassandra page six");
});

test("keeps Word body, header, footer and embedded-image locations distinct", () => {
  const input = buildIndexDocumentInput(document("docx", [
    unit("body", { kind: "document_body" }, "html", "<p>جسم المستند</p>"),
    unit("header", { kind: "document_part", partKind: "header", sourcePart: "word/header1.xml" }, "html", "<p>ترويسة</p>"),
    unit("footer", { kind: "document_part", partKind: "footer", sourcePart: "word/footer1.xml" }, "html", "<p>تذييل</p>"),
    unit("figure", {
      kind: "embedded_image",
      imageId: "image-7",
      imageIndex: 7,
      parentUnitId: "body",
      sourcePart: "word/document.xml",
      sourceSha256: contentHash("image"),
    }, "markdown", "Visible diagram label"),
  ]));

  assert.equal(input.sections.length, 4);
  assert.equal(input.sections[0].location, "جسم المستند");
  assert.match(input.sections[1].location, /word\/header1\.xml/);
  assert.match(input.sections[2].location, /word\/footer1\.xml/);
  assert.match(input.sections[3].location, /image-7/);
  assert.match(input.sections[3].location, /word\/document\.xml/);
  assert.equal(input.sections.some(section => /صفحة \d/.test(section.location)), false);
});

test("preserves table captions, merged cells, nested tables and paragraph boundaries", () => {
  const input = buildIndexDocumentInput(document("docx", [
    unit("body", { kind: "document_body" }, "html", `
      <table><caption>سجلات الكلية</caption>
        <tr><th colspan="2">القيم</th></tr>
        <tr><td rowspan="2"><p>سطر أول</p><p>سطر ثان</p></td>
          <td>00123<table><caption>جدول داخلي</caption>
            <tr><td>0</td></tr></table></td></tr>
        <tr><td>00007</td></tr>
      </table>`),
  ]));
  const text = input.sections[0].text;
  const table = JSON.parse(text.slice(text.indexOf("\n") + 1));

  assert.equal(table.caption, "سجلات الكلية");
  assert.equal(table.rows.length, 3);
  assert.equal(table.rows[0][0].isHeader, true);
  assert.equal(table.rows[0][0].columnSpan, "2");
  assert.equal(table.rows[1][0].rowSpan, "2");
  assert.equal(table.rows[1][0].text, "سطر أول\nسطر ثان");
  assert.equal(table.rows[1][1].text, "00123");
  assert.equal(table.rows[1][1].nestedTables[0].caption, "جدول داخلي");
  assert.equal(table.rows[1][1].nestedTables[0].rows[0][0].text, "0");
  assert.equal(table.rows[2][0].text, "00007");
});

test("retains worksheet cell addresses, zeros and source formula metadata", () => {
  const input = buildIndexDocumentInput(document("xlsx", [
    unit("sheet-2", { kind: "worksheet", sheetNumber: 2, sheetName: "المالية" }, "structured_cells", JSON.stringify({
      sheetNumber: 2,
      sheetName: "المالية",
      rows: [{ rowNumber: 2, cells: [
        { address: "A2", text: "00123" },
        { address: "C2", text: "0", formula: "SUM(C3:C4)" },
        { address: "D2", text: "0", mergeMaster: "C2" },
      ] }],
    })),
  ]));

  assert.match(input.sections[0].location, /ورقة 2.*المالية/);
  assert.match(input.sections[0].text, /A2: "00123"/);
  assert.match(input.sections[0].text, /C2: "0"; formula="SUM\(C3:C4\)"/);
  assert.match(input.sections[0].text, /D2: "0"; mergedWith=C2/);
});

test("rejects content changed after acceptance instead of exporting it", () => {
  const value = document("pdf", [
    unit("page-1", { kind: "pdf_page", pageNumber: 1 }, "markdown", "Approved text"),
  ]);
  value.units[0].content = "Changed text";
  assert.throws(() => buildIndexDocumentInput(value), /Accepted content changed/);
});

test("rejects duplicate page references", () => {
  assert.throws(() => buildIndexDocumentInput(document("pdf", [
    unit("first", { kind: "pdf_page", pageNumber: 1 }, "markdown", "First"),
    unit("second", { kind: "pdf_page", pageNumber: 1 }, "markdown", "Second"),
  ])), /duplicate accepted source reference/);
});

test("rejects an accepted document with no searchable text", () => {
  assert.throws(() => buildIndexDocumentInput(document("docx", [
    unit("body", { kind: "document_body" }, "html", "<p> </p>"),
  ])), /no indexable text/);
});
test("preserves literal symbols in plain PDF text", () => {
  const original =
    "Use <keyspace> and <table_name>.\n\nA_B **literal**";

  const input = buildIndexDocumentInput(document("pdf", [
    unit(
      "page-1",
      { kind: "pdf_page", pageNumber: 1 },
      "plain_text",
      original,
    ),
  ]));

  assert.equal(input.sections.length, 1);
  assert.equal(input.sections[0].location, "صفحة 1");
  assert.equal(input.sections[0].text, original);
});

test("continues interpreting OCR Markdown correctly", () => {
  const input = buildIndexDocumentInput(document("pdf", [
    unit(
      "page-1",
      { kind: "pdf_page", pageNumber: 1 },
      "markdown",
      "**عنوان**\n\nنص OCR",
    ),
  ]));

  assert.equal(input.sections.length, 1);
  assert.equal(
    input.sections[0].text,
    "عنوان\n\nنص OCR",
  );
});

test("indexing preserves explicit heading levels without changing analytics text or cells", () => {
  const page = unit("page-1", { kind: "pdf_page", pageNumber: 1 }, "markdown",
    "# القبول\n\n## **شروط** التسجيل\n\nالتفاصيل");
  const pdf = buildIndexDocumentInput(document("pdf", [page]));
  assert.equal(pdf.sections[0].text, "# القبول\n\n## شروط التسجيل\n\nالتفاصيل");
  assert.deepEqual(extractContentBlocks(page).map(block => block.text), [
    "القبول", "شروط التسجيل", "التفاصيل",
  ]);

  const body = unit("body", { kind: "document_body" }, "html",
    "<article><h3>Dates</h3><h6>May</h6><table><tr><th><h4>Day</h4></th></tr></table></article>");
  const docx = buildIndexDocumentInput(document("docx", [body]));
  assert.match(docx.sections[0].text, /^### Dates\n\n###### May\n\n/);
  assert.match(docx.sections[0].text, /"text":"Day","isHeader":true/);
});
