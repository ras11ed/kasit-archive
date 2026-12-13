import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import sharp from "sharp";
import {
  processFile,
  type FileProcessingOptions,
} from "../src/process-file.js";
import { saveProcessingResult } from "../src/save-processing-result.js";
import type {
  OcrProvider,
  ImageOcrProvider,
} from "../src/ocr-provider.js";

function settings(
  ocrProvider?: OcrProvider & ImageOcrProvider,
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
    ocrProvider,
  };
}

async function temporaryDirectory(context: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), "kasit-pipeline-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

function samplePng() {
  return sharp({
    create: {
      width: 8,
      height: 8,
      channels: 3,
      background: "white",
    },
  }).png().toBuffer();
}

function offlineProvider(score = 0.95) {
  const calls = { pdf: 0, image: 0 };

  const provider: OcrProvider & ImageOcrProvider = {
    name: "offline-test",
    async extractPdf() {
      calls.pdf += 1;
      throw new Error("Unexpected PDF OCR request.");
    },
    async extractImage() {
      calls.image += 1;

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

  return { provider, calls };
}

async function sampleDocx(png: Uint8Array) {
  const zip = new JSZip();

  zip.file("[Content_Types].xml", `
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`);

  zip.file("_rels/.rels", `
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="doc" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`);

  zip.file("word/_rels/document.xml.rels", `
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="image1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/test.png"/>
</Relationships>`);

  zip.file("word/media/test.png", png);

  zip.file("word/document.xml", `
<w:document
 xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
 xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
 xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
 xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
 xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
 <w:body>
  <w:p><w:r><w:t>جامعة العلوم والتكنولوجيا</w:t></w:r></w:p>
  <w:tbl>
   <w:tblPr/><w:tblGrid><w:gridCol w:w="2000"/></w:tblGrid>
   <w:tr><w:tc>
    <w:tcPr><w:tcW w:w="2000" w:type="dxa"/></w:tcPr>
    <w:p><w:r><w:t>السجل</w:t></w:r></w:p>
   </w:tc></w:tr>
  </w:tbl>
  <w:p><w:r><w:drawing><wp:inline>
   <wp:extent cx="76200" cy="76200"/>
   <wp:docPr id="1" name="test.png"/>
   <a:graphic>
    <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
     <pic:pic>
      <pic:nvPicPr>
       <pic:cNvPr id="0" name="test.png"/><pic:cNvPicPr/>
      </pic:nvPicPr>
      <pic:blipFill>
       <a:blip r:embed="image1"/>
       <a:stretch><a:fillRect/></a:stretch>
      </pic:blipFill>
      <pic:spPr>
       <a:xfrm><a:off x="0" y="0"/><a:ext cx="76200" cy="76200"/></a:xfrm>
       <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
      </pic:spPr>
     </pic:pic>
    </a:graphicData>
   </a:graphic>
  </wp:inline></w:drawing></w:r></w:p>
  <w:sectPr/>
 </w:body>
</w:document>`);

  return zip.generateAsync({ type: "uint8array" });
}

test("detects DOCX content and preserves Arabic, tables and embedded images", async context => {
  const png = await samplePng();
  const data = await sampleDocx(png);
  const offline = offlineProvider();

  const result = await processFile(
    {
      documentId: "word-test",
      fileName: "misleading.pdf",
      data,
    },
    settings(offline.provider),
  );

  assert.equal(result.kind, "docx");
  if (result.kind !== "docx") throw new Error("Expected DOCX.");

  assert.match(result.document.content.html, /جامعة العلوم والتكنولوجيا/);
  assert.match(result.document.content.html, /<table>/);
  assert.equal(result.assets.length, 1);
  assert.deepEqual(Buffer.from(result.assets[0].data), png);
  assert.deepEqual(offline.calls, { pdf: 0, image: 1 });
  assert.equal(result.document.content.imageOcr.length, 1);
  assert.equal(
    result.document.content.coverage.embeddedImageOcr,
    true,
  );

  const saved = await saveProcessingResult(
    result,
    data,
    await temporaryDirectory(context),
  );

  const stored = JSON.parse(await readFile(saved.documentPath, "utf8"));

  assert.deepEqual(await readFile(saved.originalPath), Buffer.from(data));
  assert.equal("data" in stored.assets[0], false);
  assert.equal("data" in stored.content.images[0], false);

  const assetPath = join(saved.outputDirectory, stored.assets[0].storedFile);
  assert.deepEqual(await readFile(assetPath), png);
});

test("extracts XLSX locally with cell addresses, merges and formula results", async context => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("السجلات");

  sheet.getCell("A1").value = "اسم";
  sheet.getCell("C1").value = "القيمة";
  sheet.mergeCells("A2:B2");
  sheet.getCell("A2").value = "طالب";
  sheet.getCell("A3").value = 0;
  sheet.getCell("C3").value = { formula: "1+1", result: 2 };
  sheet.getCell("D3").value = { formula: "A3+1" };

  const data = new Uint8Array(await workbook.xlsx.writeBuffer());
  const offline = offlineProvider();

  const result = await processFile(
    { documentId: "excel-test", fileName: "data.xlsx", data },
    settings(offline.provider),
  );

  assert.equal(result.kind, "xlsx");
  if (result.kind !== "xlsx") throw new Error("Expected XLSX.");

  const extracted = result.document.content.sheets[0];
  const firstRow = extracted.rows.find(row => row.rowNumber === 1);
  const thirdRow = extracted.rows.find(row => row.rowNumber === 3);
  const formula = thirdRow?.cells.find(cell => cell.address === "C3");

  assert.equal(extracted.sheetName, "السجلات");
  assert.deepEqual(firstRow?.cells.map(cell => cell.address), ["A1", "C1"]);
  assert.ok(extracted.merges.includes("A2:B2"));
  assert.equal(formula?.formula, "1+1");
  assert.equal((formula?.value as { result?: unknown })?.result, 2);
  assert.equal(result.document.content.formulasWithoutResults, 1);
  assert.deepEqual(offline.calls, { pdf: 0, image: 0 });

  const saved = await saveProcessingResult(
    result,
    data,
    await temporaryDirectory(context),
  );

  assert.ok(saved.reviewRequestPath);
  const request = JSON.parse(
    await readFile(saved.reviewRequestPath, "utf8"),
  );

  assert.equal(request.items[0].reference.kind, "worksheet");
  assert.equal(request.items[0].reference.sheetName, "السجلات");
});

for (const score of [0.94, 0.8]) {
  test(`routes image confidence ${score} through saving and review`, async context => {
    const data = await samplePng();
    const offline = offlineProvider(score);

    const result = await processFile(
      { documentId: "image-test", fileName: "image.png", data },
      settings(offline.provider),
    );

    assert.equal(result.kind, "image");
    if (result.kind !== "image") throw new Error("Expected image.");

    const needsReview = score < 0.9;

    assert.equal(result.document.review.requiresHumanReview, needsReview);
    assert.match(result.document.pages[0].markdown, /\| اسم \|/);
    assert.equal(offline.calls.image, 1);

    const saved = await saveProcessingResult(
      result,
      data,
      await temporaryDirectory(context),
    );

    assert.deepEqual(await readFile(saved.originalPath), data);

    if (needsReview) {
      assert.ok(saved.reviewRequestPath);
      const request = JSON.parse(
        await readFile(saved.reviewRequestPath, "utf8"),
      );

      assert.equal(request.items.length, 1);
      assert.equal(request.items[0].reference.pageNumber, 1);
    } else {
      assert.equal(saved.reviewRequestPath, null);
    }
  });
}

test("rejects an oversized image before requesting OCR", async () => {
  const offline = offlineProvider();
  const options = settings(offline.provider);
  options.limits.maxImagePixels = 1;

  await assert.rejects(
    processFile(
      {
        documentId: "oversized-image",
        fileName: "image.png",
        data: await samplePng(),
      },
      options,
    ),
    /pixel/i,
  );

  assert.equal(offline.calls.image, 0);
});

test("rejects saving a different original file", async context => {
  const offline = offlineProvider();
  const data = await samplePng();

  const result = await processFile(
    { documentId: "source-test", fileName: "image.png", data },
    settings(offline.provider),
  );

  const directory = await temporaryDirectory(context);

  await assert.rejects(
    saveProcessingResult(result, Uint8Array.of(1, 2, 3), directory),
    /does not match/,
  );

  assert.deepEqual(await readdir(directory), []);
});

test("rejects unknown file content without requesting OCR", async () => {
  const offline = offlineProvider();

  await assert.rejects(
    processFile(
      {
        documentId: "unknown-test",
        fileName: "pretend.pdf",
        data: new Uint8Array(Buffer.from("not a supported document")),
      },
      settings(offline.provider),
    ),
    /identify|Unsupported/i,
  );

  assert.deepEqual(offline.calls, { pdf: 0, image: 0 });
});


for (const score of [0.9, 0.8]) {
  test("embedded Word image confidence " + score, async context => {
    const { completeStoredReview } =
      await import("../src/accept-document-cli.js");
    const { parseReviewableDocument } =
      await import("../src/document-schemas.js");
    const { acceptDocument } =
      await import("../src/accept-document.js");

    const data = await sampleDocx(await samplePng());
    const offline = offlineProvider(score);
    const result = await processFile(
      { documentId: "word-image-score", fileName: "image.docx", data },
      settings(offline.provider),
    );

    const saved = await saveProcessingResult(
      result, data, await temporaryDirectory(context),
    );

    const baseline = parseReviewableDocument(JSON.parse(
      await readFile(saved.reviewablePath, "utf8"),
    ));

    const image = baseline.units.find(
      unit => unit.reference.kind === "embedded_image",
    );

    assert.ok(image);
    assert.equal(image.score, score);
    assert.equal(
      image.reviewStatus,
      score >= 0.9 ? "auto_accepted" : "pending_review",
    );
    assert.equal(image.ocrPolicy?.threshold, 0.9);

    const request = JSON.parse(
      await readFile(saved.reviewRequestPath!, "utf8"),
    );

    assert.equal(
      request.items.some((item: { unitId: string }) =>
        item.unitId === image.unitId,
      ),
      score < 0.9,
    );

    // An image policy must never automatically approve native text.
    const invalid = structuredClone(baseline);
    const body = invalid.units.find(
      unit => unit.reference.kind === "document_body",
    )!;
    body.reviewStatus = "auto_accepted";
    body.score = 1;
    body.reasons = [];
    body.ocrPolicy = image.ocrPolicy;

    assert.throws(
      () => acceptDocument(invalid),
      /Automatic acceptance is not valid/,
    );

    const accepted = await completeStoredReview(
      saved.outputDirectory,
      { reviewerName: "Fixture reviewer" },
    );

    const acceptedImage = accepted.accepted.units.find(
      unit => unit.unitId === image.unitId,
    );

    assert.ok(acceptedImage);
    assert.equal(
      acceptedImage.approval.method,
      score >= 0.9 ? "automatic" : "human",
    );


    assert.equal(acceptedImage.reference.kind, "embedded_image");
    if (acceptedImage.reference.kind !== "embedded_image") throw new Error("Expected embedded image reference.");
    const imageReference = acceptedImage.reference;
    assert.equal(imageReference.parentUnitId, "document-body");
    assert.equal(imageReference.sourcePart, "word/document.xml");
    assert.equal("pageNumber" in imageReference, false);
    const imageSections = accepted.indexExport.input.sections.filter(section => section.location.includes(imageReference.imageId));
    assert.ok(imageSections.length > 0);
    assert.ok(imageSections.every(section => section.location.includes("word/document.xml")));

    assert.equal(offline.calls.image, 1);
  });
}

test("Word images require an OCR provider", async () => {
  const data = await sampleDocx(await samplePng());

  await assert.rejects(
    processFile(
      { documentId: "word-no-provider", fileName: "image.docx", data },
      settings(),
    ),
    /OCR provider is required for embedded DOCX images/,
  );
});

test("reuses image OCR across Word body and header locations", async () => {
  const { extractDocx } = await import("../src/extract-docx.js");
  const { processDocxImages } =
    await import("../src/process-docx-images.js");

  const config = settings();
  const data = await sampleDocx(await samplePng());
  const extracted = await extractDocx(
    { documentId: "shared-image", fileName: "shared.docx", data },
    {
      ...config.limits.docx,
      maxFileBytes: config.limits.maxFileBytes,
    },
  );

  const offline = offlineProvider();
  const output = await processDocxImages(
    {
      ...extracted,
      images: [
        ...extracted.images,
        { ...extracted.images[0], imageId: "docx-image-2" },
      ],
      parts: [
        ...extracted.parts,
        {
          partId: "header-1",
          kind: "header",
          sourcePart: "word/header1.xml",
          html: '<p><img src="archive-image:docx-image-2"></p>',
          warnings: [],
        },
      ],
    },
    {
      limits: {
        maxFileBytes: config.limits.maxFileBytes,
        maxPixels: config.limits.maxImagePixels,
      },
      ocrProvider: offline.provider,
    },
  );

  assert.equal(output.length, 2);
  assert.equal(offline.calls.image, 1);
  assert.deepEqual(
    output.map(image => image.location.parentUnitId),
    ["document-body", "header-1"],
  );
  assert.equal(output[1].location.sourcePart, "word/header1.xml");
  assert.equal(output[0].sourceSha256, output[1].sourceSha256);
});


for (const kind of ["image", "docx"] as const) {
  test("unread figure reaches review for " + kind, async context => {
    const { parseReviewableDocument } =
      await import("../src/document-schemas.js");

    const png = await samplePng();
    const data = kind === "docx" ? await sampleDocx(png) : png;
    const offline = offlineProvider(0.99);
    const readImage = offline.provider.extractImage.bind(
      offline.provider,
    );

    offline.provider.extractImage = async input => {
      const result = await readImage(input);
      const page = result.pages[0];

      page.markdown += "\n\n![img-0.jpeg](img-0.jpeg)";
      page.blocks = [
        ...(page.blocks ?? []),
        { type: "image", imageId: "img-0.jpeg" },
      ];

      return result;
    };

    const result = await processFile(
      {
        documentId: "unread-figure-" + kind,
        fileName: kind === "docx" ? "figure.docx" : "figure.png",
        data,
      },
      settings(offline.provider),
    );

    const saved = await saveProcessingResult(
      result,
      data,
      await temporaryDirectory(context),
    );

    const baseline = parseReviewableDocument(JSON.parse(
      await readFile(saved.reviewablePath, "utf8"),
    ));

    const referenceKind = kind === "docx"
      ? "embedded_image"
      : "image";

    const unit = baseline.units.find(
      item => item.reference.kind === referenceKind,
    );

    assert.ok(unit);
    assert.equal(unit.score, null);
    assert.equal(unit.reviewStatus, "pending_review");
    assert.ok(unit.reasons.includes("unresolved_image_region"));

    if (kind === "docx") {
      assert.equal(
        unit.ocrPolicy?.policyVersion,
        "ocr-block-min-average-v2",
      );
    } else {
      assert.equal(
        baseline.policyVersion,
        "ocr-block-min-average-v2",
      );
    }

    assert.ok(saved.reviewRequestPath);

    const request = JSON.parse(
      await readFile(saved.reviewRequestPath, "utf8"),
    );

    assert.ok(request.items.some(
      (item: { unitId: string }) => item.unitId === unit.unitId,
    ));

    assert.equal(offline.calls.image, 1);
  });
}


for (const kind of ["image", "docx"] as const) {
  test("figure annotations are saved and reviewed for " + kind,
    async context => {
      const { parseFigureAnnotations } =
        await import("../src/figure-annotations.js");
      const { completeStoredReview } =
        await import("../src/accept-document-cli.js");

      const png = await samplePng();
      const data = kind === "docx" ? await sampleDocx(png) : png;
      const offline = offlineProvider(0.99);
      const readImage = offline.provider.extractImage.bind(
        offline.provider,
      );

      offline.provider.extractImage = async input => {
        const result = await readImage(input);
        const page = result.pages[0];

        page.markdown += "\n\n![img-0.jpeg](img-0.jpeg)";
        page.blocks = [
          ...(page.blocks ?? []),
          { type: "image", imageId: "img-0.jpeg" },
        ];
        page.figureAnnotations = parseFigureAnnotations([{
          id: "img-0.jpeg",
          imageAnnotation: JSON.stringify({
            kind: "diagram",
            visibleText: ["Search and retrieve", "Record 00123"],
            unreadableText: false,
          }),
        }]);

        return result;
      };

      const result = await processFile(
        {
          documentId: "figure-annotation-" + kind,
          fileName: kind === "docx" ? "figure.docx" : "figure.png",
          data,
        },
        settings(offline.provider),
      );

      const saved = await saveProcessingResult(
        result, data, await temporaryDirectory(context),
      );

      const baseline = JSON.parse(
        await readFile(saved.reviewablePath, "utf8"),
      );

      const unit = baseline.units.find(
        (item: { reference: { kind: string } }) =>
          item.reference.kind === (
            kind === "docx" ? "embedded_image" : "image"
          ),
      );

      assert.ok(unit);
      assert.match(unit.content, /Search and retrieve/);
      assert.match(unit.content, /Record 00123/);
      assert.equal(unit.score, null);
      assert.equal(unit.reviewStatus, "pending_review");
      assert.ok(unit.reasons.includes(
        "figure_annotation_requires_review",
      ));

      const stored = JSON.parse(
        await readFile(saved.documentPath, "utf8"),
      );

      const page = kind === "docx"
        ? stored.content.imageOcr[0].ocr
        : stored.pages[0];

      assert.match(page.rawMarkdown, /!\[img-0\.jpeg\]/);
      assert.equal(
        page.figureAnnotations[0].rawAnnotation !== null,
        true,
      );
      assert.equal(page.figureAnnotations[0].placement, "inline");

      const accepted = await completeStoredReview(
        saved.outputDirectory,
        { reviewerName: "Fixture reviewer" },
      );


      const acceptedUnit = accepted.accepted.units.find(item => item.unitId === unit.unitId);
      assert.ok(acceptedUnit);
      assert.equal(acceptedUnit.approval.method, "human");
      const location = acceptedUnit.reference.kind === "embedded_image"
        ? acceptedUnit.reference.imageId : "الصورة الأصلية";
      const matching = accepted.indexExport.input.sections.filter(section => section.location.includes(location));
      assert.ok(matching.some(section => section.text.includes("Search and retrieve")));
      assert.ok(matching.some(section => section.text.includes("Record 00123")));
      assert.equal(offline.calls.image, 1);
    },
  );
}
