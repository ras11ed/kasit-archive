import assert from "node:assert/strict";
import test from "node:test";
import { extractPdf } from "../src/extract-pdf.js";

// Build a tiny dummy PDF in memory. No university records or binary fixtures.
function samplePdf(): Uint8Array {
  const text = "BT /F1 16 Tf 20 200 Td (KASIT archive test 12345) Tj ET";
  const image = "q 100 0 0 100 20 20 cm BI /W 1 /H 1 /CS /RGB /BPC 8 /F /AHx ID FFFFFF> EI Q";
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
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(pdf));
}

test("extracts text and preserves the image-only page for review", async () => {
  const result = await extractPdf(samplePdf(), "dummy-document");
  assert.equal(result.pageCount, 2);
  assert.deepEqual(result.pages.map((page) => page.pageNumber), [1, 2]);
  assert.match(result.pages[0]!.text, /KASIT archive test 12345/);
  assert.equal(result.pages[1]!.text, "");
  assert.deepEqual(result.pages[1]!.flags, ["no_text_extracted"]);
  assert.ok(result.pages.every((page) => page.documentId === "dummy-document"
    && page.reviewStatus === "pending_review" && page.error === null));
});

test("rejects a damaged input rather than returning an empty success", async () => {
  await assert.rejects(extractPdf(new Uint8Array(Buffer.from("not a PDF")), "dummy"));
});

test("requires a nonempty document ID", async () => {
  await assert.rejects(extractPdf(samplePdf(), " "), /documentId/);
});
