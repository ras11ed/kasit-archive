import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeCitations } from "./citations.ts";

test("normalizes Arabic and Persian digits and grouped citations to separate UI references", () => {
  assert.equal(normalizeCitations("الخبراء [١، ۲]، المصادر [3, ١].", [1, 2, 3]),
    "الخبراء [1] [2]، المصادر [3] [1].");
  assert.equal(normalizeCitations("Source [1], count ١٥.", [1]), "Source [1], count ١٥.");
});

test("rejects unknown, missing, or fabricated source numbers", () => {
  for (const [answer, references] of [
    ["Answer [١، ٩]", [1]],
    ["Answer [1]", [1, 2]],
    ["Answer without citations", [1]],
    ["Answer [1]", []],
    ["Answer [١]", ["1"]],
  ] as const) {
    assert.throws(() => normalizeCitations(answer, references), /المراجع داخل الإجابة غير متطابقة/);
  }
});

test("allows repeated citation of the same source without inventing another source", () => {
  assert.equal(normalizeCitations("First [١], second [۱].", [1]), "First [1], second [1].");
});
