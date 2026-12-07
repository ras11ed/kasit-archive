import assert from "node:assert/strict";
import test from "node:test";
import { materializeTables } from "../src/materialize-tables.js";
import { assessOcrDocument } from "../src/assess-ocr-review.js";
import type { OcrPage } from "../src/ocr-provider.js";

const source =
  "نص قبل الجدول\n\n[tbl-0.md](tbl-0.md)\n\nنص بعد الجدول";

const validContent =
  "| الاسم | القيمة |\n| --- | --- |\n| سجل | 0 |";

function table(content: string) {
  return {
    id: "tbl-0.md",
    format: "markdown",
    content,
  };
}

function pageWithTable(content: string): OcrPage {
  const value = table(content);

  return {
    pageNumber: 1,
    markdown: materializeTables(source, [value]),
    tables: [value],
    confidenceScores: {
      averagePageConfidenceScore: 0.99,
    },
    blocks: [
      {
        type: "text",
        confidenceScores: {
          averageContentConfidenceScore: 0.99,
        },
      },
      {
        type: "table",
        tableId: value.id,
        confidenceScores: {
          averageContentConfidenceScore: 0.99,
        },
      },
    ],
  };
}

for (const [name, content] of [
  ["empty", ""],
  ["whitespace-only", "   \n\t"],
]) {
  test(`${name} table shows a warning and requires review despite 99% scores`, () => {
    const value = table(content);
    const rendered = materializeTables(source, [value]);

    assert.ok(rendered.startsWith("نص قبل الجدول"));
    assert.ok(rendered.endsWith("نص بعد الجدول"));

    assert.match(
      rendered,
      /تعذّر استخراج محتوى هذا الجدول/,
    );

    assert.ok(!rendered.includes("[tbl-0.md]"));
    assert.equal(value.content, content);

    const assessment = assessOcrDocument(
      [pageWithTable(content)],
      0.9,
    );

    assert.equal(assessment.decision, "needs_review");
    assert.equal(assessment.requiresHumanReview, true);
    assert.equal(assessment.score, null);

    assert.ok(
      assessment.pages[0].reasons.includes(
        "missing_table_confidence",
      ),
    );
  });
}

test("a valid scored table remains eligible for automatic acceptance", () => {
  const rendered = materializeTables(
    source,
    [table(validContent)],
  );

  assert.ok(rendered.includes(validContent));

  assert.ok(
    !rendered.includes("تعذّر استخراج محتوى هذا الجدول"),
  );

  const assessment = assessOcrDocument(
    [pageWithTable(validContent)],
    0.9,
  );

  assert.equal(assessment.decision, "auto_accepted");
  assert.equal(assessment.requiresHumanReview, false);
  assert.equal(assessment.score, 0.99);
});

test("a missing table ID is still rejected", () => {
  assert.throws(
    () => materializeTables(source, [{
      id: "",
      format: "markdown",
      content: "",
    }]),
    /Table ID and content are required/,
  );
});

test("an empty table without a source reference is still rejected", () => {
  assert.throws(
    () => materializeTables(
      "نص بدون مرجع جدول",
      [table("")],
    ),
    /Missing table reference/,
  );
});