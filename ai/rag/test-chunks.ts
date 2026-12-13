import assert from "node:assert/strict";
import { prepareChunks } from "./chunk-document";

const text = "هذا نص تجريبي لاختبار تقسيم الوثائق. ".repeat(50);

const chunks = prepareChunks({
  documentId: "11111111-1111-4111-8111-111111111111",
  fileName: "test-document.txt",
  sections: [
    { location: "صفحة 1", text },
    {
      location: "صفحة 2",
      text: "This is a second page for testing.",
    },
  ],
});

// كل مقطع ضمن الحجم المحدد
assert.ok(chunks.every(chunk => chunk.text.length <= 800));

// التداخل بين أول مقطعين هو 120 حرفًا
assert.equal(
  chunks[0].text.slice(-120),
  chunks[1].text.slice(0, 120)
);

// آخر مقطع حافظ على موقع الصفحة الثانية
assert.equal(chunks[chunks.length - 1].location, "صفحة 2");

console.table(
  chunks.map(chunk => ({
    index: chunk.chunkIndex,
    location: chunk.location,
    characters: chunk.text.length,
  }))
);

console.log("نجح اختبار التقسيم والتداخل وحفظ الموقع ✅");