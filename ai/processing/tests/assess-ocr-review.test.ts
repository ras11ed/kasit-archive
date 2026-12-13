import test from "node:test";
import assert from "node:assert/strict";
import { assessOcrDocument } from "../src/assess-ocr-review.js";
import type { OcrPage } from "../src/ocr-provider.js";

function makePage(score: number, pageNumber = 1): OcrPage {
  return {
    pageNumber,
    markdown: "نص المستند",
    blocks: [
      {
        type: "text",
        confidenceScores: {
          averageContentConfidenceScore: score,
        },
      },
    ],
    tables: [],
  };
}

test("accepts confidence exactly at the threshold", () => {
  const result = assessOcrDocument([makePage(0.9)], 0.9);

  assert.equal(result.decision, "auto_accepted");
  assert.equal(result.requiresHumanReview, false);
  assert.equal(result.score, 0.9);
});

test("a weak region requires review despite a high page average", () => {
  const weakPage = makePage(0.79);

  weakPage.confidenceScores = {
    averagePageConfidenceScore: 0.99,
  };

  const result = assessOcrDocument(
    [makePage(0.99, 2), weakPage],
    0.9,
  );

  assert.equal(result.decision, "needs_review");
  assert.equal(result.score, 0.79);
  assert.equal(result.pages[0].requiresHumanReview, false);
  assert.equal(result.pages[1].requiresHumanReview, true);
});

test("missing region confidence requires human review", () => {
  const page = makePage(0.99);
  page.blocks = [{ type: "text" }];

  const result = assessOcrDocument([page], 0.9);

  assert.equal(result.score, null);
  assert.equal(result.decision, "needs_review");
  assert.ok(result.pages[0].reasons.includes("missing_confidence"));
});

test("a page average cannot replace missing block scores", () => {
  const page = makePage(0.99);
  page.blocks = [];
  page.confidenceScores = {
    averagePageConfidenceScore: 0.99,
  };

  const result = assessOcrDocument([page], 0.9);

  assert.equal(result.score, null);
  assert.equal(result.decision, "needs_review");
  assert.ok(result.pages[0].reasons.includes("missing_blocks"));
});

test("a table without a scored matching region requires review", () => {
  const page = makePage(0.99);

  page.tables = [
    {
      id: "tbl-0.md",
      format: "markdown",
      content: "| اسم |\n| --- |\n| أحمد |",
    },
  ];

  const result = assessOcrDocument([page], 0.9);

  assert.equal(result.score, null);
  assert.equal(result.decision, "needs_review");
  assert.ok(
    result.pages[0].reasons.includes("missing_table_confidence"),
  );
});

test("includes a scored table when determining document confidence", () => {
  const page = makePage(0.99);

  page.tables = [
    {
      id: "tbl-0.md",
      format: "markdown",
      content: "| اسم |\n| --- |\n| أحمد |",
    },
  ];

  page.blocks!.push({
    type: "table",
    tableId: "tbl-0.md",
    confidenceScores: {
      averageContentConfidenceScore: 0.91,
    },
  });

  const result = assessOcrDocument([page], 0.9);

  assert.equal(result.score, 0.91);
  assert.equal(result.decision, "auto_accepted");
});


test("an unread image region blocks a confident title", () => {
  const page = makePage(0.999);

  page.blocks!.push({
    type: "image",
    imageId: "img-0.jpeg",
  });

  page.confidenceScores = {
    averagePageConfidenceScore: 0.999,
  };

  const result = assessOcrDocument([page], 0.9);

  assert.equal(result.policyVersion, "ocr-block-min-average-v2");
  assert.equal(result.decision, "needs_review");
  assert.equal(result.score, null);
  assert.ok(
    result.pages[0].reasons.includes("unresolved_image_region"),
  );
  assert.deepEqual(
    result.pages[0].regions.find(region => region.type === "image"),
    {
      blockIndex: 1,
      type: "image",
      score: null,
      requiresHumanReview: true,
    },
  );
});

test("image classification confidence is not text coverage", () => {
  const page = makePage(0.99);

  page.blocks!.push({
    type: "image",
    confidenceScores: {
      averageContentConfidenceScore: 1,
      blockTypeConfidenceScore: 1,
    },
  });

  const result = assessOcrDocument([page]);

  assert.equal(result.score, null);
  assert.equal(result.requiresHumanReview, true);
});

test("an OCR image placeholder requires review without an image block", () => {
  const page = makePage(0.99);
  page.markdown = "# Clear title\n\n![img-0.jpeg](img-0.jpeg)";

  const result = assessOcrDocument([page]);

  assert.equal(result.score, null);
  assert.equal(result.decision, "needs_review");
  assert.ok(
    result.pages[0].reasons.includes("unresolved_image_region"),
  );
});

test("an image-only OCR region cannot be automatically accepted", () => {
  const page = makePage(0.99);
  page.markdown = "![img-0.jpeg](img-0.jpeg)";
  page.blocks = [{ type: "image", imageId: "img-0.jpeg" }];

  const result = assessOcrDocument([page]);

  assert.equal(result.score, null);
  assert.equal(result.decision, "needs_review");
  assert.equal(result.pages[0].regions[0].requiresHumanReview, true);
});
