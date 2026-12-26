import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { processImageDocument } from "../src/process-image.js";
import { prepareTableScan, gridMismatch } from "../src/table-scan.js";

function table(color = "black", inset = 0) {
  return sharp(Buffer.from(`<svg width="660" height="420">
    <rect width="660" height="420" fill="white"/>
    <path stroke="${color}" stroke-width="3" fill="none"
      d="M${30+inset} 30 H${630-inset} L630 390 H30 Z M330 150 V390
         M${30+inset*2/3} 150 H${630-inset*2/3} M${30+inset/3} 270 H${630-inset/3}"/>
    <text x="320" y="100" font-size="25">الطلبة</text></svg>`));
}

const grid = { rows: 3, columns: 2, cells: 5 };

test("a merged header matches the visual grid without changing clear input", async () => {
  const data = await table().png().toBuffer();
  assert.deepEqual(await prepareTableScan(data), { grid });
  const row = "<tr><td>هندسة</td><td>٢٥</td></tr>";
  const html = (rows: string) => [{ format: "html",
    content: `<table><tr><th colspan="2">الطلبة</th></tr>${rows}</table>` }];
  assert.equal(gridMismatch(grid, html(row + row)), false);
  assert.equal(gridMismatch(grid, html(row)), true);
  assert.equal(gridMismatch(grid, html(row + '<tr><td colspan="2">٢٥</td></tr>')), true);
  assert.equal(await prepareTableScan(await table("white").png().toBuffer()), undefined);
});

test("corrects skew, perspective, faded lines and small cells without losing the grid", async () => {
  for (const image of [table().rotate(3, { background: "white" }), table("black", 30),
    table("#aaa"), table().resize(200)]) {
    const scan = await prepareTableScan(await image.png().toBuffer());
    assert.deepEqual(scan?.grid, grid);
    assert.ok(scan?.png);
    assert.deepEqual((await prepareTableScan(scan.png))?.grid, grid);
  }
});

test("a missed table warns the reviewer without changing source bytes or OCR text", async () => {
  const data = await table("#aaa").png().toBuffer();
  const original = Buffer.from(data);
  const result = await processImageDocument({ documentId: "scan", fileName: "scan.png", data }, {
    limits: { maxFileBytes: 1000000, maxPixels: 1000000 },
    ocrProvider: { name: "mock", async extractImage(input) {
      assert.notDeepEqual(input.data, original);
      assert.equal(input.mimeType, "image/png");
      return { model: "mock", pages: [{ pageNumber: 1, markdown: "الطلبة" }] };
    } },
  });
  assert.deepEqual(data, original);
  assert.equal(result.pages[0].markdown, "الطلبة");
  assert.ok(result.pages[0].reviewAssessment.reasons.includes("table_grid_mismatch"));
});

test("whitespace separates an aligned numeric body without cutting its title", async () => {
  const numbers = Array.from({ length: 5 }, (_, y) =>
    Array.from({ length: 6 }, (_, x) =>
      `<text x="${55 + x * 80}" y="${75 + y * 36}">123</text>`).join("")).join("");
  const png = await sharp(Buffer.from(`<svg width="550" height="250">
    <rect width="550" height="250" fill="white"/>
    <rect x="100" y="15" width="320" height="8" fill="black"/>
    <g font-family="DejaVu Sans" font-size="20">${numbers}</g></svg>`)).png().toBuffer();
  const scan = await prepareTableScan(png);
  assert.deepEqual(scan?.grid, { borderless: true, rows: 5, columns: 6, cells: 30 });
  assert.ok(scan?.png);
  const { data, info } = await sharp(scan.png).greyscale().raw().toBuffer({ resolveWithObject: true });
  assert.ok(info.width > 550);
  const title = data.subarray(18 * info.width, 19 * info.width);
  assert.equal(title.lastIndexOf(0) - title.indexOf(0) + 1, 320);
  const html = (cells: number) => [{ format: "html", content:
    "<table><tr><th colspan='7'>عنوان</th></tr>" +
    ("<tr><td>القسم</td>" + "<td>١٢٣</td>".repeat(cells) + "</tr>").repeat(5) + "</table>" }];
  assert.equal(gridMismatch(scan.grid, html(6)), false);
  assert.equal(gridMismatch(scan.grid, html(5)), true);
});
