import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import {
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import sharp from "sharp";

import {
  processAndSaveFile,
} from "../src/process-and-save.js";
import {
  completeStoredReview,
} from "../src/accept-document-cli.js";
import { exportIndexDocument } from "../src/export-index-document-cli.js";
import type {
  FileProcessingOptions,
} from "../src/process-file.js";
import type {
  OcrProvider,
  ImageOcrProvider,
} from "../src/ocr-provider.js";

async function temporaryDirectory(context: TestContext) {
  const directory = await mkdtemp(
    join(tmpdir(), "kasit-completion-"),
  );

  context.after(() =>
    rm(directory, { recursive: true, force: true }),
  );

  return directory;
}

function options(
  provider?: OcrProvider & ImageOcrProvider,
): FileProcessingOptions {
  return {
    limits: {
      maxFileBytes: 2000000,
      maxPages: 10,
      maxImagePixels: 1024,
      docx: {
        maxImages: 10,
        maxTotalImageBytes: 1000000,
      },
      xlsx: {
        maxSheets: 10,
        maxRowsPerSheet: 100,
        maxColumnsPerSheet: 20,
        maxCells: 1000,
      },
    },
    reviewThreshold: 0.9,
    ocrProvider: provider,
  };
}

function offlineProvider(
  score = 0.95,
): OcrProvider & ImageOcrProvider {
  return {
    name: "offline-test",

    async extractPdf() {
      throw new Error("Unexpected PDF OCR request.");
    },

    async extractImage() {
      return {
        model: "offline-test",
        pages: [{
          pageNumber: 1,
          markdown: "نص السجل\n\n[tbl-0.md](tbl-0.md)",
          tables: [{
            id: "tbl-0.md",
            format: "markdown",
            content: "| اسم |\n| --- |\n| أحمد |",
          }],
          confidenceScores: {
            averagePageConfidenceScore: 0.99,
          },
          blocks: [
            {
              type: "text",
              confidenceScores: {
                averageContentConfidenceScore: score,
              },
            },
            {
              type: "table",
              tableId: "tbl-0.md",
              confidenceScores: {
                averageContentConfidenceScore: 0.96,
              },
            },
          ],
        }],
      };
    },
  };
}

async function imagePackage(
  context: TestContext,
  score = 0.95,
) {
  const root = await temporaryDirectory(context);

  const data = await sharp({
    create: {
      width: 8,
      height: 8,
      channels: 3,
      background: "white",
    },
  }).png().toBuffer();

  return processAndSaveFile(
    {
      documentId: "generated-image",
      fileName: "generated.png",
      data,
    },
    options(offlineProvider(score)),
    root,
  );
}

test("reviewed image exports whole sections without local chunking", async context => {
  const output = await imagePackage(context);

  assert.equal(output.accepted, null);
  const accepted = await completeStoredReview(output.saved.outputDirectory, { reviewerName: "Fixture reviewer" });
  assert.equal(accepted.indexExport.input.sections.length, 1);
  assert.equal(accepted.indexExport.input.documentId, "generated-image");
  assert.equal(accepted.indexExport.input.sections[0].location, "الصورة الأصلية");
  assert.match(accepted.indexExport.input.sections[0].text, /نص السجل/);
  assert.match(accepted.indexExport.input.sections[0].text, /أحمد/);
  assert.deepEqual(
    JSON.parse(await readFile(accepted.indexExport.outputPath, "utf8")),
    accepted.indexExport.input,
  );
  assert.equal(
    (await readdir(output.saved.outputDirectory))
      .some(name => name.startsWith("chunks-")),
    false,
  );
});

test("a weak block pauses processing despite a high page average", async context => {
  const output = await imagePackage(context, 0.8);

  assert.equal(
    output.result.document.reviewStatus,
    "pending_review",
  );

  assert.equal(output.accepted, null);
  assert.equal(output.indexExport, null);
  assert.ok(output.saved.reviewRequestPath);

  const files = await readdir(
    output.saved.outputDirectory,
  );

  assert.equal(
    files.some(name => name.startsWith("accepted-")),
    false,
  );
  assert.equal(files.some(name => name.startsWith("index-input-")), false);

  await assert.rejects(
    completeStoredReview(output.saved.outputDirectory),
    /Human approval is required/,
  );
});

test("human review exports corrected sections and their approval record", async context => {
  const output = await imagePackage(context, 0.8);
  const reviewPath = join(output.saved.outputDirectory, "page-1-review.md");
  const review = await readFile(reviewPath, "utf8");
  await writeFile(reviewPath, review.replace("نص السجل", "النص بعد المراجعة البشرية"), "utf8");
  const accepted = await completeStoredReview(output.saved.outputDirectory, { reviewerName: "Fixture reviewer" });
  assert.match(accepted.indexExport.input.sections[0].text, /النص بعد المراجعة البشرية/);
  assert.ok(accepted.accepted.units.every(unit => unit.approval.method === "human"));
  assert.equal((await readdir(output.saved.outputDirectory)).some(name => name.startsWith("chunks-")), false);
  const request = JSON.parse(await readFile(join(output.saved.outputDirectory, "review-request.json"), "utf8"));
  assert.equal(request.status, "completed");
});

test("rejects an original changed after acceptance", async context => {
  const output = await imagePackage(context);
  const accepted = await completeStoredReview(output.saved.outputDirectory, { reviewerName: "Fixture reviewer" });

  await writeFile(
    output.saved.originalPath,
    Uint8Array.of(1, 2, 3),
  );

  await assert.rejects(
    exportIndexDocument(accepted.acceptedPath),
    /Stored original changed/,
  );
});

test("rejects accepted content changed after approval", async context => {
  const output = await imagePackage(context);
  const result = await completeStoredReview(output.saved.outputDirectory, { reviewerName: "Fixture reviewer" });

  const accepted = JSON.parse(await readFile(
    result.acceptedPath,
    "utf8",
  ));

  accepted.units[0].content += "\nChanged after approval.";

  await writeFile(
    result.acceptedPath,
    JSON.stringify(accepted),
    "utf8",
  );

  await assert.rejects(
    exportIndexDocument(result.acceptedPath),
    /does not match its reviewable source/,
  );
});



test("Excel exports worksheet references, real cell coordinates and zero values", async context => {
  const root = await temporaryDirectory(context);
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("السجلات");
  sheet.getCell("A1").value = "اسم";
  sheet.getCell("C1").value = "القيمة";
  sheet.getCell("A2").value = "طالب";
  sheet.getCell("C2").value = 0;
  const data = new Uint8Array(await workbook.xlsx.writeBuffer());
  const output = await processAndSaveFile({ documentId: "generated-excel", fileName: "generated.xlsx", data }, options(), root);
  assert.equal(output.result.kind, "xlsx");
  assert.equal(output.indexExport, null);
  const accepted = await completeStoredReview(output.saved.outputDirectory, { reviewerName: "Fixture reviewer" });
  const input = accepted.indexExport.input;
  assert.equal(input.sections.length, 1);
  assert.match(input.sections[0].location, /السجلات/);
  for (const address of ["A1", "A2", "C1", "C2"]) assert.ok(input.sections[0].text.includes(address + ": "));
  assert.match(input.sections[0].text, /C2: "0"/);
  assert.ok(accepted.accepted.units.every(unit => unit.reference.kind === "worksheet" && !("pageNumber" in unit.reference)));
});

async function generatedDocx() {
  const zip = new JSZip();

  zip.file("[Content_Types].xml", `
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`);

  zip.file("_rels/.rels", `
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="doc" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`);

  zip.file("word/document.xml", `
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p>
      <w:r><w:t>جامعة العلوم والتكنولوجيا</w:t></w:r>
    </w:p>
    <w:tbl>
      <w:tblPr/>
      <w:tblGrid><w:gridCol w:w="2000"/></w:tblGrid>
      <w:tr><w:tc>
        <w:tcPr><w:tcW w:w="2000" w:type="dxa"/></w:tcPr>
        <w:p><w:r><w:t>السجل الجامعي</w:t></w:r></w:p>
      </w:tc></w:tr>
    </w:tbl>
    <w:sectPr/>
  </w:body>
</w:document>`);

  return zip.generateAsync({ type: "uint8array" });
}

test("Word exports its table and body location without invented page numbers", async context => {
  const root = await temporaryDirectory(context);
  const output = await processAndSaveFile({ documentId: "generated-word", fileName: "generated.docx", data: await generatedDocx() }, options(), root);
  assert.equal(output.result.kind, "docx");
  assert.equal(output.indexExport, null);
  const accepted = await completeStoredReview(output.saved.outputDirectory, { reviewerName: "Fixture reviewer" });
  assert.equal(accepted.indexExport.input.sections[0].location, "جسم المستند");
  assert.match(accepted.indexExport.input.sections[0].text, /جامعة العلوم والتكنولوجيا/);
  assert.match(accepted.indexExport.input.sections[0].text, /"text"\s*:\s*"السجل الجامعي"/);
  assert.ok(accepted.accepted.units.every(unit => unit.reference.kind === "document_body" && !("pageNumber" in unit.reference)));
  assert.equal(accepted.accepted.coverage?.headers, true);
  assert.equal(accepted.accepted.coverage?.footers, true);
});

function nativePdfSample() {
  const texts = ['Use <keyspace> and **literal**.', 'Second page A_B and <table_name>.'];
  const streams = texts.map(text => 'BT /F1 14 Tf 50 750 Td (' + text.replace(/[\\()]/g, '\\$&') + ') Tj ET');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R >> >> /Contents 4 0 R >>',
    '<< /Length ' + Buffer.byteLength(streams[0]) + ' >>\nstream\n' + streams[0] + '\nendstream',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R >> >> /Contents 6 0 R >>',
    '<< /Length ' + Buffer.byteLength(streams[1]) + ' >>\nstream\n' + streams[1] + '\nendstream',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let output = '%PDF-1.4\n'; const offsets = [0];
  objects.forEach((object,index) => { offsets.push(Buffer.byteLength(output)); output += (index+1)+' 0 obj\n'+object+'\nendobj\n'; });
  const xref = Buffer.byteLength(output);
  output += 'xref\n0 '+(objects.length+1)+'\n0000000000 65535 f \n';
  output += offsets.slice(1).map(offset => String(offset).padStart(10,'0')+' 00000 n \n').join('');
  output += 'trailer\n<< /Size '+(objects.length+1)+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n';
  return Buffer.from(output);
}

test("native PDF symbols survive extraction, review and export for every page", async context => {
  const root = await temporaryDirectory(context);
  const data = nativePdfSample();
  const output = await processAndSaveFile({ documentId: "literal-native-pdf", fileName: "literal.pdf", data }, options(), root);
  assert.equal(output.result.kind, "pdf");
  assert.equal(output.indexExport, null);
  const baseline = JSON.parse(await readFile(output.saved.reviewablePath, "utf8"));
  assert.equal(baseline.units.length, 2);
  assert.ok(baseline.units.every((unit: { contentFormat: string }) => unit.contentFormat === "plain_text"));
  const accepted = await completeStoredReview(output.saved.outputDirectory, { reviewerName: "Native PDF reviewer" });
  assert.deepEqual(accepted.indexExport.input.sections.map(section => section.location), ["صفحة 1", "صفحة 2"]);
  assert.equal(accepted.indexExport.input.sections[0].text, "Use <keyspace> and **literal**.");
  assert.equal(accepted.indexExport.input.sections[1].text, "Second page A_B and <table_name>.");
  assert.deepEqual(await readFile(output.saved.originalPath), data);
});
