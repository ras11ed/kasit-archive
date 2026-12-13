import assert from "node:assert/strict";
import test from "node:test";
import { materializeTables } from "../src/materialize-tables.js";
import { Marked } from "marked";
import { tableToData } from "../src/build-index-document.js";
const table = {
  id: "tbl-0.md",
  format: "markdown",
  content: "| المؤشر | النتيجة |\n| --- | --- |\n| الأول | مستوفٍ |",
};

test("places table content between surrounding paragraphs", () => {
  const source = "مقدمة\n\n[tbl-0.md](tbl-0.md)\n\nخاتمة";

  assert.equal(
    materializeTables(source, [table]),
    `مقدمة\n\n${table.content}\n\nخاتمة`,
  );
});

test("supports an escaped table reference", () => {
  assert.equal(
    materializeTables("[tbl-0.md]\\(tbl-0.md\\)", [table]),
    table.content,
  );
});

test("preserves a page without tables", () => {
  assert.equal(materializeTables("نص الصفحة", []), "نص الصفحة");
});

test("rejects table content without a matching reference", () => {
  assert.throws(
    () => materializeTables("نص الصفحة", [table]),
    /Missing table reference/,
  );
});

test("rejects repeated references", () => {
  const source =
    "[tbl-0.md](tbl-0.md)\n\n[tbl-0.md](tbl-0.md)";

  assert.throws(
    () => materializeTables(source, [table]),
    /Repeated table reference/,
  );
});

test("rejects duplicate table IDs", () => {
  assert.throws(
    () =>
      materializeTables("[tbl-0.md](tbl-0.md)", [table, table]),
    /Duplicate table ID/,
  );
});
test("preserves merged HTML headers through Markdown conversion", () => {
  const html = [
    "<table>",
    '<tr><th rowspan="2">التخصص</th>',
    '<th colspan="2">البكالوريوس</th></tr>',
    "<tr><th>س 1</th><th>س 2</th></tr>",
    "<tr><td>تخصص أ</td><td>0</td><td>12</td></tr>",
    "</table>",
  ].join("");

  const materialized = materializeTables(
    "[tbl-0.html](tbl-0.html)",
    [{ id: "tbl-0.html", format: "html", content: html }],
  );

  const parser = new Marked({ gfm: true });
  const data = tableToData(
    parser.parse(materialized, { async: false }),
  );

  assert.deepEqual(data.rows[0], [
    {
      text: "التخصص",
      isHeader: true,
      rowSpan: "2",
      columnSpan: "1",
      nestedTables: [],
    },
    {
      text: "البكالوريوس",
      isHeader: true,
      rowSpan: "1",
      columnSpan: "2",
      nestedTables: [],
    },
  ]);

  assert.match(JSON.stringify(data.rows[2]), /"text":"0"/);
});