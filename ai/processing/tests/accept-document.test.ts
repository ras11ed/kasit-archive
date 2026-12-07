import assert from "node:assert/strict";
import test from "node:test";
import {
  acceptDocument,
  type UnitReview,
} from "../src/accept-document.js";
import {
  contentHash,
  type ReviewableDocument,
} from "../src/reviewable-document.js";

function sampleDocument(score = 0.95): ReviewableDocument {
  const content = "نص السجل الأصلي";
  const pending = score < 0.9;

  return {
    schemaVersion: 1,
    documentId: "review-test",
    fileKind: "pdf",
    source: {
      fileName: "sample.pdf",
      mimeType: "application/pdf",
      sizeBytes: 100,
      sha256: "a".repeat(64),
      storedFile: "original.pdf",
    },
    policyVersion: "ocr-block-min-average-v1",
    threshold: 0.9,
    score,
    reviewStatus: pending ? "pending_review" : "auto_accepted",
    coverage: null,
    units: [{
      unitId: "page-1",
      reference: { kind: "pdf_page", pageNumber: 1 },
      contentFormat: "markdown",
      content,
      sourceContentHash: contentHash(content),
      reviewStatus: pending ? "pending_review" : "auto_accepted",
      reviewFile: pending ? "page-1-review.md" : null,
      score,
      reasons: pending ? ["low_confidence"] : [],
      regions: [],
    }],
  };
}

function humanReview(
  document: ReviewableDocument,
  unitId = document.units[0].unitId,
): UnitReview {
  const unit = document.units.find(item => item.unitId === unitId);

  if (!unit) throw new Error("Missing test unit.");

  return {
    documentId: document.documentId,
    originalSha256: document.source.sha256,
    unitId,
    sourceContentHash: unit.sourceContentHash,
    correctedContent: "نص السجل المصحح",
    reviewerName: "Test reviewer",
    reviewedAt: "2026-10-20T10:00:00.000Z",
  };
}

test("accepts confidence exactly at 90 without a human reviewer", () => {
  const accepted = acceptDocument(sampleDocument(0.9));

  assert.equal(accepted.status, "accepted");
  assert.equal(accepted.units[0].approval.method, "automatic");
  assert.equal("reviewerName" in accepted.units[0].approval, false);
});

test("blocks a pending unit without human approval", () => {
  assert.throws(
    () => acceptDocument(sampleDocument(0.8)),
    /Missing human approval/,
  );
});

test("combines automatic acceptance and human correction", () => {
  const document = sampleDocument();
  const pending = sampleDocument(0.8).units[0];

  pending.unitId = "page-2";
  pending.reference = { kind: "pdf_page", pageNumber: 2 };
  pending.reviewFile = "page-2-review.md";

  document.units.push(pending);
  document.reviewStatus = "pending_review";
  document.score = 0.8;

  const review = humanReview(document, "page-2");
  const accepted = acceptDocument(document, [review]);

  assert.equal(accepted.units[0].approval.method, "automatic");
  assert.equal(accepted.units[1].approval.method, "human");
  assert.equal(accepted.units[1].content, review.correctedContent);
  assert.equal(
    accepted.units[1].acceptedContentHash,
    contentHash(review.correctedContent),
  );
  assert.equal(
    accepted.units[1].sourceContentHash,
    pending.sourceContentHash,
  );
  assert.equal(document.units[1].content, "نص السجل الأصلي");
});

test("rejects source text changed after assessment", () => {
  const document = sampleDocument();
  document.units[0].content += " تعديل";

  assert.throws(
    () => acceptDocument(document),
    /Source content changed/,
  );
});

test("rejects a review linked to a different original file", () => {
  const document = sampleDocument(0.8);
  const review = humanReview(document);
  review.originalSha256 = "b".repeat(64);

  assert.throws(
    () => acceptDocument(document, [review]),
    /does not match its source/,
  );
});

test("rejects duplicate approvals for the same unit", () => {
  const document = sampleDocument(0.8);
  const review = humanReview(document);

  assert.throws(
    () => acceptDocument(document, [review, review]),
    /duplicate unit review/,
  );
});

test("does not trust an automatic label with an invalid score", () => {
  for (const score of [0.89, NaN, Infinity, 1.1]) {
    const document = sampleDocument();
    document.units[0].score = score;

    assert.throws(
      () => acceptDocument(document),
      /Automatic acceptance is not valid/,
    );
  }
});

function worksheetDocument(): ReviewableDocument {
  const document = sampleDocument(0.8);
  const content = JSON.stringify({
    sheetNumber: 1,
    sheetName: "السجلات",
    rows: [{
      rowNumber: 1,
      cells: [{
        address: "A1",
        columnNumber: 1,
        text: "طالب",
      }],
    }],
  });

  document.fileKind = "xlsx";
  document.source.fileName = "sample.xlsx";
  document.source.mimeType =
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  document.source.storedFile = "original.xlsx";
  document.policyVersion = "native-unscored-v1";
  document.threshold = null;
  document.score = null;

  document.units[0] = {
    unitId: "sheet-1",
    reference: {
      kind: "worksheet",
      sheetNumber: 1,
      sheetName: "السجلات",
    },
    contentFormat: "structured_cells",
    content,
    sourceContentHash: contentHash(content),
    reviewStatus: "pending_review",
    reviewFile: "sheet-1-review.json",
    score: null,
    reasons: ["native_content_has_no_ocr_confidence"],
    regions: [],
  };

  return document;
}

test("accepts a reviewed worksheet while retaining cell references", () => {
  const document = worksheetDocument();
  const review = humanReview(document);
  review.correctedContent = document.units[0].content;

  const accepted = acceptDocument(document, [review]);
  const sheet = JSON.parse(accepted.units[0].content);

  assert.equal(sheet.rows[0].cells[0].address, "A1");
  assert.equal(accepted.units[0].reference.kind, "worksheet");
});

test("rejects changing the worksheet identity during review", () => {
  const document = worksheetDocument();
  const review = humanReview(document);
  const changed = JSON.parse(document.units[0].content);
  changed.sheetName = "ورقة مختلفة";
  review.correctedContent = JSON.stringify(changed);

  assert.throws(
    () => acceptDocument(document, [review]),
    /does not match its source reference/,
  );
});
