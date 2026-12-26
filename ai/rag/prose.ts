const size = 800;
const overlap = 120;
const sentences = new Intl.Segmenter("ar", { granularity: "sentence" });

// Keep short introductory lines with the paragraph they describe. A new
// Markdown heading starts a new topic even if the old one would still fit.
function paragraphs(text: string): string[] {
  const chunks: string[] = [];
  for (const topic of text.trim().split(/(?=^#{1,6}[ \t]+\S)/m)) {
    let start = 0;
    for (const boundary of topic.matchAll(/\r?\n(?:[ \t]*\r?\n)+/g)) {
      if (boundary.index - start < overlap) continue;
      chunks.push(topic.slice(start, boundary.index).trim());
      start = boundary.index + boundary[0].length;
    }
    chunks.push(topic.slice(start).trim());
  }
  return chunks.filter(Boolean);
}

export function proseChunks(text: string): string[] {
  return paragraphs(text).flatMap(splitLong);
}

function splitLong(text: string): string[] {
  const chunks: string[] = [];
  let start = 0;
  while (start + size < text.length) {
    // Include lookahead so the artificial window end isn't a sentence break.
    const window = text.slice(start, start + size + overlap);
    let cut = 0;
    for (const { index } of sentences.segment(window)) {
      if (index > size) break;
      if (index >= size / 2) cut = index;
    }
    if (!cut) {
      for (const space of window.slice(0, size).matchAll(/\s/g)) {
        if (space.index >= size / 2) cut = space.index + 1;
      }
    }
    let end = start + (cut || size);
    // Both ends of the overlapping slice must be valid UTF-16 boundaries.
    while (/[\uDC00-\uDFFF]/.test(text[end]) || /[\uDC00-\uDFFF]/.test(text[end - overlap])) end--;
    const piece = text.slice(start, end);
    if (piece.trim()) chunks.push(piece);
    start = end - overlap;
  }
  if (text.slice(start).trim()) chunks.push(text.slice(start));
  return chunks;
}

// Compare neighbouring sentence groups. Unscored prose still uses sentence boundaries.
export async function semanticProseChunks(
  text: string,
  embed: (probes: string[]) => Promise<number[][]>,
  budget = 64,
): Promise<string[]> {
  let probes = new Map<string, number>();
  const parts = paragraphs(text).map((part) => {
    const groups: { start: number; id: number }[] = [];
    let start = 0;
    if (part.length > size && probes.size < budget) {
      const candidates = new Map(probes);
      for (const { index, segment } of sentences.segment(part)) {
        if (candidates.size >= budget) break;
        const end = index + segment.length;
        if (end - start < 200) continue;
        let stop = Math.min(start + 400, end);
        if (/[\uDC00-\uDFFF]/.test(part[stop])) stop--;
        const sample = part.slice(start, stop).trim();
        if (sample) {
          if (!candidates.has(sample)) candidates.set(sample, candidates.size);
          groups.push({ start, id: candidates.get(sample)! });
        }
        start = end;
      }
      // A single distinct sample has no semantic transition to evaluate.
      if (groups.some(({ id }) => id !== groups[0].id)) probes = candidates;
      else groups.length = 0;
    }
    return { part, groups };
  });

  const vectors = probes.size > 1 ? await embed([...probes.keys()]) : [];
  const chunks: string[] = [];
  for (const { part, groups } of parts) {
    // Similarity varies across passages. Detect drops
    // relative to this paragraph instead of treating every score below 0.8 as a split.
    const scores = groups.slice(1).map(({ id }, i) => {
      const left = vectors[groups[i].id],
        right = vectors[id];
      if (!left || !right || left.length !== right.length) return 1;
      const dot = left.reduce((sum, x, k) => sum + x * right[k], 0);
      return dot / (Math.hypot(...left) * Math.hypot(...right));
    });
    const sorted = [...scores].sort((a, b) => a - b);
    const baseline = sorted[Math.floor(sorted.length * 0.75)] ?? 0;
    const cutoff = Math.max(0.45, baseline - Math.max(0.025, (1 - baseline) * 0.15));
    let start = 0;
    for (let i = 0; i < scores.length; i++) {
      const boundary = groups[i + 1].start;
      if (scores[i] >= cutoff || part.length - boundary < 240) continue;
      // Prefer the end of a weak transition over a run of tiny fragments.
      if (scores[i + 1] < scores[i] && groups[i + 2].start - start <= size) continue;
      chunks.push(...splitLong(part.slice(start, boundary)));
      start = boundary;
    }
    chunks.push(...splitLong(part.slice(start)));
  }
  return chunks;
}
