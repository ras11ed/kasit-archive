import test from "node:test";
import assert from "node:assert/strict";
import {
  FIGURE_ANNOTATION_FORMAT,
  parseFigureAnnotations,
  materializeFigureAnnotations,
} from "../src/figure-annotations.js";
import {
  MistralOcrProvider,
  type MistralOcrClient,
} from "../src/mistral-ocr-provider.js";
import { assessOcrDocument } from "../src/assess-ocr-review.js";

const payload = {
  kind: "diagram",
  visibleText: [
    "Review / manage QA reports",
    "Search and retrieve",
    "Upload course file",
    "Record 00123",
  ],
  unreadableText: false,
};

function image(annotation: string | null = JSON.stringify(payload)) {
  return {
    id: "img-0.jpeg",
    topLeftX: 10,
    topLeftY: 20,
    bottomRightX: 600,
    bottomRightY: 400,
    imageAnnotation: annotation,
  };
}

test("places transcribed labels at their figure reference", () => {
  const parsed = parseFigureAnnotations([image()]);
  const result = materializeFigureAnnotations(
    "Before\n\n![img-0.jpeg](img-0.jpeg)\n\nAfter",
    parsed,
  );

  assert.match(result.markdown, /Search and retrieve/);
  assert.match(result.markdown, /Record 00123/);
  assert.ok(
    result.markdown.indexOf("Before") <
      result.markdown.indexOf("Search and retrieve"),
  );
  assert.ok(
    result.markdown.indexOf("Search and retrieve") <
      result.markdown.indexOf("After"),
  );
  assert.equal(result.annotations[0].placement, "inline");
  assert.equal(result.annotations[0].confidence, null);
  assert.equal(result.annotations[0].requiresHumanReview, true);
  assert.equal(
    result.annotations[0].rawAnnotation,
    JSON.stringify(payload),
  );
  assert.deepEqual(result.annotations[0].boundingBox, {
    left: 10, top: 20, right: 600, bottom: 400,
  });
});

test("escapes visible labels instead of treating them as HTML", () => {
  const parsed = parseFigureAnnotations([image(JSON.stringify({
    ...payload,
    visibleText: ["Search <records> & retrieve"],
  }))]);

  const result = materializeFigureAnnotations(
    "![img-0.jpeg](img-0.jpeg)",
    parsed,
  );

  assert.match(
    result.markdown,
    /Search &lt;records&gt; &amp; retrieve/,
  );
  assert.equal(result.markdown.includes("<records>"), false);
});

for (const raw of [null, "not valid JSON"]) {
  test("does not invent text for annotation " + String(raw), () => {
    const parsed = parseFigureAnnotations([image(raw)]);
    const original = "![img-0.jpeg](img-0.jpeg)";
    const result = materializeFigureAnnotations(original, parsed);

    assert.equal(result.markdown, original);
    assert.deepEqual(result.annotations[0].visibleText, []);
    assert.equal(
      result.annotations[0].status,
      raw === null ? "missing" : "invalid",
    );
    assert.equal(result.annotations[0].requiresHumanReview, true);
  });
}

test("records when figure text is appended without an inline marker", () => {
  const result = materializeFigureAnnotations(
    "Page text",
    parseFigureAnnotations([image()]),
  );

  assert.equal(result.annotations[0].placement, "page_end");
  assert.match(result.markdown, /img-0\.jpeg/);
  assert.match(result.markdown, /Upload course file/);
});

test("rejects duplicate figure identities", () => {
  assert.throws(
    () => parseFigureAnnotations([image(), image()]),
    /Duplicate OCR image ID/,
  );
});

test("annotation text still requires review with confident text blocks", () => {
  const result = assessOcrDocument([{
    pageNumber: 1,
    markdown: "A confident title",
    blocks: [{
      type: "title",
      confidenceScores: {
        averageContentConfidenceScore: 0.999,
      },
    }],
    figureAnnotations: parseFigureAnnotations([image()]),
  }]);

  assert.equal(result.score, null);
  assert.equal(result.decision, "needs_review");
  assert.ok(result.pages[0].reasons.includes(
    "figure_annotation_requires_review",
  ));
});

test("Mistral provider requests and retains figure annotations", async () => {
  const rawMarkdown = "# Title\n\n![img-0.jpeg](img-0.jpeg)";

  const client: MistralOcrClient = {
    ocr: {
      async process(request) {
        assert.deepEqual(
          request.bboxAnnotationFormat,
          FIGURE_ANNOTATION_FORMAT,
        );
        assert.equal(request.includeImageBase64, false);

        return {
          model: "offline-annotation-test",
          usageInfo: { pagesProcessed: 1 },
          pages: [{
            index: 0,
            markdown: rawMarkdown,
            images: [image()],
            dimensions: null,
          }],
        };
      },
    },
  };

  const provider = new MistralOcrProvider({
    apiKey: "offline-test-key",
    model: "offline-annotation-test",
    timeoutMs: 1000,
  }, client);

  const result = await provider.extractImage({
    fileName: "figure.png",
    mimeType: "image/png",
    data: Uint8Array.of(1),
  });

  assert.equal(result.pages[0].markdown, rawMarkdown);
  assert.deepEqual(
    result.pages[0].figureAnnotations?.[0].visibleText,
    payload.visibleText,
  );
});
