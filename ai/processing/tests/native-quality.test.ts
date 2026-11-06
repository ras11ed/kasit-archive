import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ExcelJS from "exceljs";
import sharp from "sharp";
import JSZip from "jszip";

import {
  processFile,
  type FileProcessingOptions,
} from "../src/process-file.js";
import { assessNativeQuality } from "../src/assess-native-quality.js";
import { saveProcessingResult } from "../src/save-processing-result.js";

const options: FileProcessingOptions = {
  limits: {
    maxFileBytes: 1000000,
    maxPages: 10,
    maxImagePixels: 1000000,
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
};

async function csvFixture() {
  const data = Buffer.from(
    'الرمز,القيمة\n00123,0\n"سطر\nثان",7\n',
    "utf8",
  );

  const result = await processFile(
    {
      documentId: "quality-csv",
      fileName: "quality.csv",
      data,
    },
    options,
  );

  if (result.kind !== "csv") {
    throw new Error("Expected CSV.");
  }

  return { data, result };
}

async function excelFixture(withIssues = false) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("السجلات");

  sheet.getCell("A1").value = "00123";
  sheet.getCell("B1").value = 0;
  sheet.mergeCells("A2:C2");
  sheet.getCell("A2").value = "نص عربي";

  sheet.getCell("D3").value = withIssues
    ? { formula: "1+1" }
    : { formula: "1+1", result: 2 };

  if (withIssues) {
    const png = await sharp({
      create: {
        width: 8,
        height: 8,
        channels: 3,
        background: "white",
      },
    }).png().toBuffer();

    const imageId = workbook.addImage({
      extension: "png",
      base64: "data:image/png;base64," + png.toString("base64"),
    });

    sheet.addImage(imageId, "F1:G2");
  }

  const data = new Uint8Array(
    await workbook.xlsx.writeBuffer(),
  );

  const result = await processFile(
    {
      documentId: "quality-excel",
      fileName: "quality.xlsx",
      data,
    },
    options,
  );

  if (result.kind !== "xlsx") {
    throw new Error("Expected XLSX.");
  }

  return { data, result };
}

test("CSV quality preserves Arabic, leading zeros and multiline values", async () => {
  const { data, result } = await csvFixture();
  const report = await assessNativeQuality(result, data);

  assert.equal(report?.qualityScorePercent, 100);
  assert.equal(report?.automaticAcceptanceAllowed, false);
  assert.equal(report?.requiresHumanReview, true);
  assert.equal(result.document.reviewStatus, "pending_review");

  const rows = result.document.content.table.rows;

  assert.equal(rows[1]?.cells[0]?.text, "00123");
  assert.equal(rows[1]?.cells[1]?.text, "0");
  assert.equal(rows[2]?.cells[0]?.text, "سطر\nثان");
});

test("quality detects a value changed after extraction", async () => {
  const { data, result } = await csvFixture();
  const cell = result.document.content.table.rows[1]?.cells[1];

  assert.ok(cell);

  cell.value = "9";
  cell.text = "9";

  const report = await assessNativeQuality(result, data);

  assert.equal(
    report?.checks.find(
      check => check.id === "cell_values_match_source",
    )?.status,
    "failed",
  );

  assert.equal(report?.requiresHumanReview, true);
});

test("quality detects a missing cell", async () => {
  const { data, result } = await csvFixture();
  const row = result.document.content.table.rows[1];

  assert.ok(row);
  row.cells.pop();

  const report = await assessNativeQuality(result, data);

  assert.equal(
    report?.checks.find(
      check => check.id === "structure_matches_source",
    )?.status,
    "failed",
  );
});

test("quality rejects a different original file", async () => {
  const { result } = await csvFixture();

  await assert.rejects(
    assessNativeQuality(
      result,
      Buffer.from("a,b\n1,2\n"),
    ),
    /source does not match/,
  );
});

test("Excel quality preserves zero, merged cells and cached formula results", async () => {
  const { data, result } = await excelFixture();
  const report = await assessNativeQuality(result, data);

  assert.equal(report?.qualityScorePercent, 100);

  assert.equal(
    report?.checks.find(
      check => check.id === "structure_matches_source",
    )?.status,
    "passed",
  );

  assert.equal(
    report?.checks.find(
      check => check.id === "cell_values_match_source",
    )?.status,
    "passed",
  );

  assert.equal(result.document.reviewStatus, "pending_review");
});

test("Excel quality flags missing formula results and unassessed images", async () => {
  const { data, result } = await excelFixture(true);
  const report = await assessNativeQuality(result, data);

  assert.equal(
    report?.checks.find(
      check => check.id === "formula_results_available",
    )?.status,
    "failed",
  );

  assert.equal(
    report?.checks.find(
      check => check.id === "no_unassessed_visual_parts",
    )?.status,
    "failed",
  );

  assert.equal(report?.automaticAcceptanceAllowed, false);
});

test("saving CSV writes a quality report without changing review policy", async context => {
  const root = await mkdtemp(
    join(tmpdir(), "kasit-native-quality-"),
  );

  context.after(() =>
    rm(root, { recursive: true, force: true }),
  );

  const { data, result } = await csvFixture();

  const saved = await saveProcessingResult(
    result,
    data,
    root,
  );

  assert.ok(saved.qualityAssessmentPath);

  const report = JSON.parse(
    await readFile(saved.qualityAssessmentPath, "utf8"),
  );

  const document = JSON.parse(
    await readFile(saved.documentPath, "utf8"),
  );

  assert.equal(report.documentId, result.document.documentId);
  assert.equal(report.sourceSha256, result.document.source.sha256);
  assert.equal(report.qualityScorePercent, 100);

  assert.equal(
    document.qualityAssessmentFile,
    "quality-assessment.json",
  );

  assert.equal(document.reviewStatus, "pending_review");
  assert.equal(document.review.score, null);
  assert.ok(saved.reviewRequestPath);
});
async function wordQualityFixture(merged = false) {
  const zip = new JSZip();

  const wordNamespace =
    "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

  const relationshipNamespace =
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

  zip.file("[Content_Types].xml", `
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels"
    ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml"
    ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/header1.xml"
    ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>
  <Override PartName="/word/footer1.xml"
    ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>
</Types>`);

  zip.file("_rels/.rels", `
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="document"
    Type="${relationshipNamespace}/officeDocument"
    Target="word/document.xml"/>
</Relationships>`);

  zip.file("word/_rels/document.xml.rels", `
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="header1"
    Type="${relationshipNamespace}/header"
    Target="header1.xml"/>
  <Relationship Id="footer1"
    Type="${relationshipNamespace}/footer"
    Target="footer1.xml"/>
</Relationships>`);

  zip.file("word/header1.xml", `
<w:hdr xmlns:w="${wordNamespace}">
  <w:p><w:r><w:t>ترويسة رقم 101</w:t></w:r></w:p>
</w:hdr>`);

  zip.file("word/footer1.xml", `
<w:ftr xmlns:w="${wordNamespace}">
  <w:p><w:r><w:t>تذييل رقم 201</w:t></w:r></w:p>
</w:ftr>`);

  const firstCell = `
<w:tc>
  <w:tcPr>
    ${merged ? '<w:gridSpan w:val="2"/>' : ""}
  </w:tcPr>
  <w:p><w:r><w:t>اسم</w:t></w:r></w:p>
</w:tc>`;

  const secondCell = merged ? "" : `
<w:tc>
  <w:tcPr/>
  <w:p><w:r><w:t>قيمة</w:t></w:r></w:p>
</w:tc>`;

  zip.file("word/document.xml", `
<w:document xmlns:w="${wordNamespace}"
 xmlns:r="${relationshipNamespace}">
  <w:body>
    <w:p>
      <w:r>
        <w:t xml:space="preserve">جامعة العلوم والتكنولوجيا </w:t>
      </w:r>
      <w:r><w:t>00123</w:t></w:r>
    </w:p>
    <w:tbl>
      <w:tblPr/>
      <w:tblGrid>
        <w:gridCol w:w="2400"/>
        <w:gridCol w:w="2400"/>
      </w:tblGrid>
      <w:tr>${firstCell}${secondCell}</w:tr>
    </w:tbl>
    <w:sectPr>
      <w:headerReference w:type="default" r:id="header1"/>
      <w:footerReference w:type="default" r:id="footer1"/>
    </w:sectPr>
  </w:body>
</w:document>`);

  const data = await zip.generateAsync({
    type: "uint8array",
  });

  const result = await processFile(
    {
      documentId: "quality-word",
      fileName: "quality.docx",
      data,
    },
    options,
  );

  if (result.kind !== "docx") {
    throw new Error("Expected DOCX.");
  }

  return { data, result };
}

test("Word quality checks Arabic text, headers, footers and a simple table", async () => {
  const { data, result } = await wordQualityFixture();
  const report = await assessNativeQuality(result, data);

  assert.equal(report?.scope, "native_docx_extraction");
  assert.equal(report?.qualityScorePercent, 100);
  assert.equal(report?.automaticAcceptanceAllowed, false);
  assert.equal(report?.requiresHumanReview, true);

  assert.equal(
    report?.checks.find(
      check => check.id === "body_text_matches_source",
    )?.status,
    "passed",
  );

  assert.equal(
    report?.checks.find(
      check => check.id === "part_text_matches_source",
    )?.status,
    "passed",
  );

  assert.equal(
    report?.checks.find(
      check => check.id === "table_structure_matches_source",
    )?.status,
    "passed",
  );

  assert.equal(result.document.reviewStatus, "pending_review");
});

test("Word quality detects text changed after extraction", async () => {
  const { data, result } = await wordQualityFixture();

  result.document.content.html =
    result.document.content.html.replace("00123", "99999");

  const report = await assessNativeQuality(result, data);

  assert.equal(
    report?.checks.find(
      check => check.id === "body_text_matches_source",
    )?.status,
    "failed",
  );
});

test("Word quality detects a missing header", async () => {
  const { data, result } = await wordQualityFixture();

  result.document.content.parts =
    result.document.content.parts.filter(
      part => part.kind !== "header",
    );

  const report = await assessNativeQuality(result, data);

  assert.equal(
    report?.checks.find(
      check => check.id === "referenced_parts_match_source",
    )?.status,
    "failed",
  );

  assert.equal(
    report?.checks.find(
      check => check.id === "part_text_matches_source",
    )?.status,
    "failed",
  );
});

test("Word quality detects a table removed from extracted content", async () => {
  const { data, result } = await wordQualityFixture();

  result.document.content.html =
    result.document.content.html.replace(
      /<table\b[\s\S]*?<\/table>/gi,
      "",
    );

  const report = await assessNativeQuality(result, data);

  assert.equal(
    report?.checks.find(
      check => check.id === "table_structure_matches_source",
    )?.status,
    "failed",
  );
});

test("Word quality detects an image reference without matching OCR", async () => {
  const { data, result } = await wordQualityFixture();

  result.document.content.html +=
    '<p><img src="archive-image:missing-image"></p>';

  const report = await assessNativeQuality(result, data);

  assert.equal(
    report?.checks.find(
      check => check.id === "image_references_have_ocr",
    )?.status,
    "failed",
  );
});

test("Word quality leaves complex table verification incomplete", async () => {
  const { data, result } = await wordQualityFixture(true);
  const report = await assessNativeQuality(result, data);

  assert.equal(report?.qualityScorePercent, null);

  assert.equal(
    report?.checks.find(
      check => check.id === "complex_content_verification",
    )?.status,
    "not_checked",
  );

  assert.equal(report?.requiresHumanReview, true);
});

test("Word quality rejects a different original file", async () => {
  const { result } = await wordQualityFixture();

  await assert.rejects(
    assessNativeQuality(
      result,
      Buffer.from("different original"),
    ),
    /source does not match/,
  );
});

test("saving Word writes its quality report and retains pending review", async context => {
  const root = await mkdtemp(
    join(tmpdir(), "kasit-word-quality-"),
  );

  context.after(() =>
    rm(root, { recursive: true, force: true }),
  );

  const { data, result } = await wordQualityFixture();

  const saved = await saveProcessingResult(
    result,
    data,
    root,
  );

  assert.ok(saved.qualityAssessmentPath);

  const report = JSON.parse(
    await readFile(saved.qualityAssessmentPath, "utf8"),
  );

  const document = JSON.parse(
    await readFile(saved.documentPath, "utf8"),
  );

  assert.equal(report.fileKind, "docx");
  assert.equal(report.scope, "native_docx_extraction");
  assert.equal(report.sourceSha256, document.source.sha256);
  assert.equal(report.qualityScorePercent, 100);

  assert.equal(document.reviewStatus, "pending_review");
  assert.equal(document.review.score, null);
  assert.ok(saved.reviewRequestPath);
});