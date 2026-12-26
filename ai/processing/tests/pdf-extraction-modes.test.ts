import assert from "node:assert/strict";
import test from "node:test";
import { processPdfDocument, type PdfOcrMode } from "../src/process-document.js";
import { processFile } from "../src/process-file.js";
import { fragmentedArabic } from "../src/extract-pdf.js";
import type { OcrProvider } from "../src/ocr-provider.js";

// One selectable-text page and one image-only page; no external OCR needed.
function mixedPdf(size = 0, grid?: string): Uint8Array {
  const image = grid ?? "q 100 0 0 100 20 20 cm BI /W 1 /H 1 /CS /RGB /BPC 8 /F /AHx ID FFFFFF> EI Q";
  const text = "BT /F1 16 Tf 20 200 Td (Native text 123) Tj ET" +
    (size ? " " + image.replaceAll("100", String(size)) : "");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 6 0 R] /Count 2 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(text)} >>\nstream\n${text}\nendstream`,
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << >> /Contents 7 0 R >>",
    `<< /Length ${Buffer.byteLength(image)} >>\nstream\n${image}\nendstream`,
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

const limits = { maxFileBytes: 100000, maxPages: 3 };
const input = () => ({ documentId: "mode-fixture", fileName: "mixed.pdf", data: mixedPdf() });

test("a selectable footer cannot mask a scan, and a small logo does not trigger OCR", async () => {
  for (const size of [15, 180]) {
    const document = await processPdfDocument({ ...input(), data: mixedPdf(size) }, {
      limits, ocrMode: "missing_text", ocrProvider: {
        name: "mock", async extractPdf({ pageNumbers }) {
          assert.deepEqual(pageNumbers, size === 15 ? [2] : [1, 2]);
          return { model: null, pages: pageNumbers.map(pageNumber => ({ pageNumber, markdown: "قائمة حضور" })) };
        },
      },
    });
    assert.equal(document.pages[0].markdown, size === 15 ? "Native text 123" : "قائمة حضور");
    assert.equal(document.pages[0].reviewStatus, "pending_review");
  }
});

test("Arabic fragmentation is distinct from normal prose and conjunctions", () => {
  assert.ok(fragmentedArabic("خط ة البرن ا مج و م ه ا ر ا ت الطلب ة"));
  assert.ok(!fragmentedArabic("خطة البرنامج و مهارات الطلبة و التدريب و التعليم و البحث و التطوير"));
});

test("blank OCR keeps native text for review", async () => {
  const result = await processPdfDocument({ ...input(), data: mixedPdf(180) }, {
    limits, ocrMode: "missing_text", ocrProvider: {
      name: "blank", async extractPdf({ pageNumbers }) {
        return { model: null, pages: pageNumbers.map(pageNumber => ({ pageNumber, markdown: "" })) };
      },
    },
  });
  assert.equal(result.pages[0].markdown, "Native text 123");
  assert.equal(result.pages[0].contentFormat, "plain_text");
});

test("native-only never calls the provider, including on an image-only page", async () => {
  let calls = 0;
  const fail = async () => {
    calls += 1;
    throw new Error("No external call is allowed.");
  };
  const provider = { name: "must-not-run", extractImage: fail, extractPdf: fail };
  const document = await processPdfDocument(input(), { limits, ocrMode: "native_only", ocrProvider: provider });
  assert.equal(calls, 0);
  assert.deepEqual(document.ocrPageNumbers, []);
  assert.match(document.pages[0].markdown, /Native text 123/);
  assert.equal(document.pages[0].nativeTextStatus, "available");
  assert.equal(document.pages[1].nativeTextStatus, "empty");
  assert.equal(document.pages[1].markdown, "");
  assert.equal(document.pages[1].reviewStatus, "pending_review");
  assert.ok(document.pages[1].reviewAssessment.reasons.includes("empty_text"));
});

test("the file-processing interface supports native-only with no provider configured", async () => {
  const result = await processFile(input(), { ocrMode: "native_only", limits: {
    ...limits, maxImagePixels: 100000,
    docx: { maxImages: 5, maxTotalImageBytes: 100000 },
    xlsx: { maxSheets: 5, maxRowsPerSheet: 100, maxColumnsPerSheet: 20, maxCells: 1000 },
  } });
  assert.equal(result.kind, "pdf");
  if (result.kind !== "pdf") throw new Error("Expected PDF.");
  assert.deepEqual(result.document.ocrPageNumbers, []);
  assert.equal(result.document.pages.length, 2);
});

for (const mode of ["all_pages", "missing_text"] as const) {
  test(`${mode} requests exactly the intended pages using a mock`, async () => {
    const requested: number[][] = [];
    const provider: OcrProvider = { name: "fixture", async extractPdf(request) {
      requested.push([...request.pageNumbers]);
      return { model: "local-mock", pages: request.pageNumbers.map(pageNumber => ({
        pageNumber, markdown: `نص تجريبي ${pageNumber}`, tables: [], blocks: [],
      })) };
    } };
    const document = await processPdfDocument(input(), { limits, ocrMode: mode, ocrProvider: provider });
    assert.deepEqual(requested, [mode === "all_pages" ? [1, 2] : [2]]);
    assert.equal(document.pages[1].extractionMethod, "ocr");
    assert.equal(document.pages[0].extractionMethod, mode === "all_pages" ? "ocr" : "native_pdf");
    assert.ok(document.pages.every(page => page.reviewStatus === "pending_review"));
  });
}

test("OCR mode without a provider fails clearly instead of returning native results", async () => {
  await assert.rejects(processPdfDocument(input(), { limits, ocrMode: "all_pages" }), /OCR provider is required/);
});

test("an unknown mode is rejected before any provider call", async () => {
  let calls = 0;
  await assert.rejects(processPdfDocument(input(), {
    limits, ocrMode: "unknown" as PdfOcrMode,
    ocrProvider: { name: "fixture", async extractPdf() { calls++; throw new Error("Unexpected call"); } },
  }), /Invalid OCR mode/);
  assert.equal(calls, 0);
});

test("a corrected table is sent once and keeps its original PDF page number", async () => {
  const lines = "q 1 0.05 -0.05 1 20 20 cm 0.7 w 0 0 240 240 re " +
    "0 120 m 240 120 l 120 0 m 120 240 l S Q";
  const calls: string[] = [];
  const doc = await processPdfDocument({ ...input(), data: mixedPdf(0, lines) }, {
    limits: { ...limits, maxFileBytes: 1000000 }, ocrMode: "all_pages",
    ocrProvider: {
      name: "mock",
      async extractImage({ mimeType }) {
        calls.push(mimeType);
        return { model: "image", pages: [{ pageNumber: 1, markdown: "جدول" }] };
      },
      async extractPdf({ pageNumbers }) {
        calls.push(pageNumbers.join(","));
        return { model: "local", pages: [{ pageNumber: 1, markdown: "نص" }] };
      },
    },
  });
  assert.deepEqual(calls.sort(), ["1", "image/png"]);
  assert.deepEqual(doc.pages.map(page => page.markdown), ["نص", "جدول"]);
  assert.deepEqual(doc.pages.map(page => page.model), ["local", "image"]);
  assert.deepEqual(doc.pages[1].tableGrid, { rows: 2, columns: 2, cells: 4 });
});
