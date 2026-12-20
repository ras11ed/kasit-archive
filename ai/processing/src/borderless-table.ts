import sharp, { type Sharp } from "sharp";

// Group adjacent ink coordinates, allowing small gaps inside a word or number.
function bands(counts: Uint16Array, minimum: number, gap: number) {
  const spans: { start: number; end: number }[] = [];
  for (let i = 0; i < counts.length; i++) {
    if (counts[i] < minimum) continue;
    const last = spans.at(-1);
    if (last && i - last.end <= gap) last.end = i;
    else spans.push({ start: i, end: i });
  }
  return spans;
}

function projection(data: Buffer, width: number, threshold: number) {
  const rows = new Uint16Array(data.length / width);
  for (let i = 0; i < data.length; i++) if (data[i] < threshold) rows[Math.floor(i / width)]++;
  const columns = (start: number, end: number) => {
    const counts = new Uint16Array(width);
    for (let y = start; y <= end; y++) {
      // Ignore thin horizontal rules but keep broad headings intact.
      if (rows[y] > width / 2 && !(rows[y - 1] > width / 2 && rows[y + 1] > width / 2)) continue;
      for (let x = 0; x < width; x++) if (data[y * width + x] < threshold) counts[x]++;
    }
    return counts;
  };
  return { rows, columns };
}

export function borderlessTable(pixels: Buffer, width: number) {
  const { rows, columns } = projection(pixels, width, 155);
  const lines = bands(rows, 8, 3).flatMap(({ start, end }) => {
    const h = end - start + 1;
    if (h < 5) return [];
    const cells = bands(columns(start, end), 1, h * 0.65)
      .filter(c => c.end - c.start + 1 >= h * 0.22 && c.end - c.start + 1 <= h * 3);
    return cells.length >= 4 ? [{ start, end, cells, h }] : [];
  });
  if (lines.length < 4) return;
  // Repeated vertical alignment distinguishes columns from ordinary prose.
  const support = new Uint16Array(width);
  for (const { cells } of lines) {
    for (const c of cells) for (let x = c.start; x <= c.end; x++) support[x]++;
  }
  const centers = bands(support, lines.length * 0.85, 1).map(c => (c.start + c.end) / 2);
  if (centers.length < 4 || centers.at(-1)! - centers[0] < width * 0.35) return;
  const body = lines.filter(({ cells }) => centers.every(x => cells.some(c => c.start <= x && x <= c.end)));
  if (body.length < 4 || body.length < lines.length * 0.75) return;
  const height = body.map(l => l.h).sort((a, b) => a - b)[Math.floor(body.length / 2)];
  // Exclude an isolated header separated from the repeated body by a large gap.
  if (body[1].start - body[0].end > height * 2.5 && body[2].start - body[1].end < height) body.shift();
  if (body.length < 4 || body.some((line, i) => i && line.start - body[i - 1].end > height * 6)) return;
  const cuts = centers.slice(1).map((x, i) => (x + centers[i]) / 2);
  if (cuts.some(x => body.some(({ cells }) => cells.some(c => c.start <= x && x <= c.end)))) return;
  return { cuts, width, height, grid: {
    borderless: true, rows: body.length, columns: centers.length, cells: body.length * centers.length,
  }};
}

// Keep the entire page. Move a cut to the edge of a word if a title or
// merged label crosses the gutter; never slice a glyph to insert whitespace.
export async function spaceColumns(image: Sharp, layout: NonNullable<ReturnType<typeof borderlessTable>>) {
  const { data, info: { width, height } } = await image.greyscale().raw().toBuffer({ resolveWithObject: true });
  const scale = width / layout.width;
  const padding = Math.floor(Math.min(layout.height * scale * 1.6, width * 0.45 / layout.cuts.length));
  const target = width + padding * layout.cuts.length;
  const output = Buffer.alloc(target * height, 255);
  const { rows, columns } = projection(data, width, 210);
  const lines = bands(rows, 4, Math.max(2, layout.height * scale * 0.22));
  if (!lines.length) return;
  let top = 0;
  for (const [i, line] of lines.entries()) {
    const next = lines[i + 1];
    const bottom = next ? Math.floor((line.end + next.start + 1) / 2) : height;
    const words = bands(columns(top, bottom - 1), 1, layout.height * scale * 0.6);
    const cuts = layout.cuts.map(x => {
      const cut = Math.round(x * scale);
      const word = words.find(w => w.start <= cut && cut <= w.end);
      if (!word) return cut;
      return cut - word.start < word.end - cut ? word.start : word.end + 1;
    });
    for (let y = top; y < bottom; y++) {
      let left = 0, dest = y * target;
      for (const right of cuts) {
        dest += data.copy(output, dest, y * width + left, y * width + right);
        // Sample the lighter side of a boundary; a glyph can start at right.
        const shade = right > 0 && right < width
          ? Math.max(data[y * width + right - 1], data[y * width + right]) : 255;
        output.fill(shade, dest, dest + padding);
        dest += padding;
        left = right;
      }
      data.copy(output, dest, y * width + left, (y + 1) * width);
    }
    top = bottom;
  }
  return sharp(output, { raw: { width: target, height, channels: 1 } }).greyscale().png().toBuffer();
}
