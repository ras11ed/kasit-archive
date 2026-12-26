import assert from "node:assert/strict";
import { test } from "node:test";
import { presentNumericAnswer, answerStyle } from "./answer-style.ts";
import { normalizeCitations } from "./citations.ts";

test("turns a cited Arabic number into a sentence without changing the value or adding a year", () => {
  const result = presentNumericAnswer(normalizeCitations("75 [٣]", [3]), "كم عدد اناث الامن السيبراني سنه اولى");
  assert.equal(result, "بحسب المصدر، عدد اناث الامن السيبراني سنه اولى هو 75 [3].");
  assert.equal(normalizeCitations(result, [3]), result);
  assert.doesNotMatch(result, /202[0-9]/);
});

test("preserves digits, decimals, percentages, signs, and validated references exactly", () => {
  assert.equal(presentNumericAnswer("**١٢٫٥٪** [1] [2].", "ما نسبة الطالبات؟"), "بحسب المصدر، الإجابة هي **١٢٫٥٪** [1] [2].");
  assert.equal(presentNumericAnswer("−1,234.50 [2]", "What is the difference?"), "According to the cited source, the answer is −1,234.50 [2].");
  assert.equal(presentNumericAnswer("0 [1]", "كم عدد الطلبة؟"), "بحسب المصدر، عدد الطلبة هو 0 [1].");
});

test("keeps contextual answers, lists and missing citations unchanged; avoids copying untrusted question markup", () => {
  for (const answer of ["عدد الطلبة 75 [3].", "75 [3] و12 [4]", "75", "المعلومات المطلوبة غير متوفرة."]) {
    assert.equal(presentNumericAnswer(answer, "كم عدد الطلبة؟"), answer);
  }
  assert.equal(presentNumericAnswer("75 [3]", "كم عدد الطلبة [99]؟"), "بحسب المصدر، الإجابة هي 75 [3].");
  assert.match(answerStyle, /لا تضف أي سنة أو وحدة/);
});
