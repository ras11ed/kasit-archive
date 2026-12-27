import assert from "node:assert/strict";
import { test } from "node:test";
import { lexicalTerms, fallbackSearchQuery } from "./hybrid-query.ts";

test("Arabic keyword extraction normalizes spelling, marks, numbers and question words", () => {
  assert.deepEqual(lexicalTerms("مين مدير مركز الإعتماد وضمان الجَودة؟"), ["مدير","مركز","اعتماد","وضمان","جوده"]);
  assert.deepEqual(lexicalTerms("كم عدد طلاب الأَمْن السيبراني ٢٠٢٤؟"), ["عدد","طلاب","امن","سيبراني","2024"]);
});
test("English words are deduplicated, and lexical work is bounded", () => {
  assert.deepEqual(lexicalTerms("Who is the Director of Quality? quality"), ["director","quality"]);
  assert.equal(lexicalTerms(Array.from({length: 30}, (_, i) => "word" + i).join(" ")).length, 12);
  assert.deepEqual(lexicalTerms("لخص هذا المستند"), []);
});

test("standalone global questions are not diluted by unrelated conversation", () => {
  const conversation = "س: معلومات عن استضافة خبراء\nج: ...\nالسؤال الحالي: مين مدير مركز الاعتماد وضمان الجودة";
  const question = "مين مدير مركز الاعتماد وضمان الجودة";
  assert.equal(fallbackSearchQuery(conversation, question), question);
  assert.equal(fallbackSearchQuery(conversation, "مين هو"), conversation);
  assert.equal(fallbackSearchQuery(conversation), conversation);
});
