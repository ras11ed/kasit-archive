import assert from "node:assert/strict";
import { test } from "node:test";
import { proseChunks, semanticProseChunks } from "./prose.ts";

test("headings, introductions and paragraph boundaries in both languages", () => {
  const first = "# شروط التسجيل\r\n\r\n" + "شروط التسجيل. ".repeat(13).trim();
  const second = "تبدأ فترة الامتحانات. ".repeat(12).trim();
  const third = "## Library\nOpening hours";
  assert.deepEqual(proseChunks(first + "\r\n\r\n" + second + "\n" + third), [first, second, third]);
  assert.deepEqual(proseChunks(" \r\n "), []);
});

test("oversized Arabic and English paragraphs split at sentences without losing content", () => {
  for (const sentence of ["كيف أسجل في هذا المساق؟ ", "What is the deadline? "]) {
    const text = sentence.repeat(100).trim();
    const chunks = proseChunks(text);
    assert.ok(chunks.length > 1);
    assert.ok(chunks.every((c) => c.length <= 800 && c.trimEnd().endsWith(sentence.trim().slice(-1))));
    assert.equal(
      chunks.reduce((a, b) => a + b.slice(120)),
      text,
    );
  }
});

test("long tokens and emoji survive hard cuts and overlap", () => {
  const text = "x" + "📚".repeat(850);
  const chunks = proseChunks(text);
  assert.ok(chunks.every((c) => c.length <= 800 && !/[\uD800-\uDFFF]/u.test(c)));
  assert.equal(
    chunks.reduce((a, b) => a + b.slice(120)),
    text,
  );
});

test("an emoji crossing the next chunk start preserves an exact overlap", () => {
  const text = "y".repeat(679) + "📚" + "z".repeat(600);
  const [first, second] = proseChunks(text);
  assert.equal(first.slice(-120), second.slice(0, 120));
  assert.equal(first + second.slice(120), text);
  assert.doesNotMatch(first + second, /[\uD800-\uDFFF]/u);
});

test("unscorable paragraphs do not spend the probe budget of another topic", async () => {
  const first = "x".repeat(812) + "\n\n" + "y".repeat(900) + "\n\n";
  const text = first + Array.from({ length: 4 }, (_, i) => "Z" + i + " hello".repeat(38) + ". ").join("");
  const chunks = await semanticProseChunks(text, async (probes) => {
    assert.deepEqual(probes.map((p) => p.slice(0, 2)), ["Z0", "Z1", "Z2", "Z3"]);
    return probes.map(() => [1]);
  });
  assert.deepEqual(chunks, proseChunks(text));
});

test("semantic splitting uses normalized similarity and preserves the topic boundary", async () => {
  const left = "الرسوم " + "أ".repeat(225) + "؟ " + "الأقساط " + "ب".repeat(225) + ". ";
  const right = "Library " + "x".repeat(225) + ". " + "Books " + "y".repeat(225) + "!";
  let calls = 0;
  const chunks = await semanticProseChunks(left + right, async (probes) => {
    calls++;
    assert.equal(probes.length, 4);
    assert.ok(probes.every((p) => p.length >= 200 && p.length <= 400));
    return [
      [0.3, 0],
      [0.2, 0],
      [0, 3],
      [0, 4],
    ];
  });
  assert.equal(calls, 1);
  assert.deepEqual(chunks, [left, right]);
});

test("coherent long passages keep the same chunk count, overlap and contents", async () => {
  const text = "في الفصل الأول يتقدم الطالب بطلب للتسجيل. ".repeat(175) + "نهاية الفصل. ".repeat(46);
  const chunks = await semanticProseChunks(text, async (probes) => {
    assert.equal(new Set(probes).size, probes.length);
    return probes.map((_, i) => [1, i % 2 ? 0.1 : 0]);
  });
  assert.deepEqual(chunks, proseChunks(text));
});

test("short topics and an unbroken token require no extra model calls", async () => {
  const text = "# Admissions\n" + "a".repeat(600) + "\n\n" + "ب".repeat(410) + "\n## Notes\n" + "c".repeat(900);
  const chunks = await semanticProseChunks(text, async () => assert.fail("unexpected inference"));
  assert.deepEqual(chunks, proseChunks(text));
});

test("a large document limits probe count and preserves the unscored tail", async () => {
  const text = Array.from({ length: 100 }, (_, i) => "Topic " + i + " " + "📚".repeat(215) + ". ").join("");
  const chunks = await semanticProseChunks(text, async (probes) => {
    assert.equal(probes.length, 64);
    assert.ok(probes.every((p) => p.length <= 400 && !/[\uD800-\uDFFF]/u.test(p)));
    return probes.map(() => [1]);
  });
  assert.deepEqual(chunks, proseChunks(text));
});

test("a relative topic change can separate passages even with high cosine values", async () => {
  const groups = ["Enrollment", "Registration", "Library", "Books"].map((w) => w + " word".repeat(45) + ". ");
  const result = await semanticProseChunks(groups.join(""), async () =>
    [0, 0.15, 0.6, 0.75].map((angle) => [Math.cos(angle), Math.sin(angle)]),
  );
  assert.deepEqual(result, [groups[0] + groups[1], (groups[2] + groups[3]).trimEnd()]);
});

test("low but consistent similarity does not split every sentence", async () => {
  const text = Array.from({ length: 6 }, (_, i) => "Topic " + i + " word".repeat(43) + ". ").join("");
  const chunks = await semanticProseChunks(text, async probes =>
    probes.map((_, i) => [Math.cos(i * 0.85), Math.sin(i * 0.85)]));
  assert.deepEqual(chunks, proseChunks(text));
});

test("semantic probing is bounded across pages while every page stays searchable", async () => {
  const { prepareSemanticChunks } = await import("./chunk-document.ts");
  const sections = Array.from({length: 25}, (_, page) => ({
    location: String(page),
    text: Array.from({ length: 4 }, (_, i) => "Page " + page + " part " + i + " word".repeat(44) + ". ").join(""),
  }));
  let probes = 0;
  const chunks = await prepareSemanticChunks({ sections, documentId: "test", fileName: "test.pdf" }, async texts => {
    probes += texts.length;
    return texts.map(() => [1]);
  });
  assert.equal(probes, 64);
  assert.equal(new Set(chunks.map(c => c.location)).size, sections.length);
  assert.ok(chunks.every(c => c.text.length <= 800));
});
