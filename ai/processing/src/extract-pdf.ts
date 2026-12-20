import { getDocument, OPS, version, type PDFPageProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import { createRequire } from "node:module";
import { dirname } from "node:path";

// Resolved as a package because the hosted build moves this code to another folder.
const pdfjsRoot = dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));

interface PositionedPdfText {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface PageResult {
  documentId: string;
  pageNumber: number;
  extractionMethod: "native_pdf";
  text: string;
  positionedText: PositionedPdfText[];
  reviewStatus: "pending_review";
  flags: ("no_text_extracted" | "extraction_failed" | "image_with_sparse_text" | "fragmented_arabic")[];
  error: "PAGE_EXTRACTION_FAILED" | null;
}

// Some Arabic font maps emit isolated letters inside words. Avoid guessing
// which spaces to remove, especially in names and identifiers.
export function fragmentedArabic(text: string) {
  const words = text.normalize("NFKC").replace(/[\u064b-\u065f\u0640]/g, "")
    .match(/[\u0621-\u063a\u0641-\u064a]+/g) ?? [];
  const isolated = words.filter(w => w.length === 1 && w !== "و").length;
  return isolated >= 5 && isolated >= words.length * 0.04;
}

async function hasLargeImage(page: PDFPageProxy) {
  const { fnArray, argsArray } = await page.getOperatorList();
  const [x, y, right, top] = page.view;
  const area = Math.abs((right - x) * (top - y));
  // Image placement maps a unit square to page coordinates. Its area is
  // the absolute determinant, independent of rotation or source resolution.
  const stack: number[] = [];
  let scale = 1;
  for (const [i, op] of fnArray.entries()) {
    if (op === OPS.save || op === OPS.paintFormXObjectBegin) stack.push(scale);
    if (op === OPS.restore || op === OPS.paintFormXObjectEnd) scale = stack.pop() ?? 1;
    const matrix = op === OPS.transform ? argsArray[i] :
      op === OPS.paintFormXObjectBegin ? argsArray[i]?.[0] : null;
    if (matrix) scale *= Math.abs(matrix[0] * matrix[3] - matrix[1] * matrix[2]);
    if ((op === OPS.paintImageXObject || op === OPS.paintInlineImageXObject) &&
        scale >= area * 0.10) return true;
  }
  return false;
}

export function openPdf(data: Uint8Array) {
  return getDocument({
    data,
    useSystemFonts: true,
    verbosity: 0,
    standardFontDataUrl: `${pdfjsRoot.replaceAll("\\", "/")}/standard_fonts/`,
    wasmUrl: `${pdfjsRoot.replaceAll("\\", "/")}/wasm/`,
  });
}

export async function extractPdf(data: Uint8Array, documentId: string) {
  if (!documentId.trim()) throw new Error("documentId must not be empty.");
  const task = openPdf(data);
  try {
    const pdf = await task.promise;
    const pages: PageResult[] = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const result: PageResult = {
        documentId, pageNumber, extractionMethod: "native_pdf", text: "",
        reviewStatus: "pending_review", flags: [], error: null,
        positionedText: [],
      };
      try {
        const page = await pdf.getPage(pageNumber);
        try {
          const content = await page.getTextContent();
          result.positionedText = content.items.flatMap((item) => {
            if (!("str" in item) || !item.str.trim()) return [];

            const x: unknown = item.transform[4];
            const y: unknown = item.transform[5];

            if (
              typeof x !== "number" || !Number.isFinite(x) ||
              typeof y !== "number" || !Number.isFinite(y)
            ) {
              return [];
            }

            return [{
              text: item.str,
              x,
              y,
              width: item.width,
              height: item.height,
            }];
          });
          result.text = content.items.map((item) =>
            "str" in item ? item.str + (item.hasEOL ? "\n" : " ") : ""
          ).join("").trim();
          if (!result.text) result.flags.push("no_text_extracted");
          else if (fragmentedArabic(result.text) &&
              (!hasCompleteNumericTable(result.positionedText) || await hasLargeImage(page))) {
            result.flags.push("fragmented_arabic");
          }
          else if (result.text.length < 240 && await hasLargeImage(page)) {
            result.flags.push("image_with_sparse_text");
          }
        } finally {
          page.cleanup();
        }
      } catch {
        result.flags.push("extraction_failed");
        result.error = "PAGE_EXTRACTION_FAILED";
      }
      pages.push(result);
    }
    return { schemaVersion: 1, documentId, parser: { name: "pdfjs-dist", version }, pageCount: pdf.numPages, pages };
  } finally {
    await task.destroy();
  }
}
export function groupPdfTextRows(items: readonly PositionedPdfText[]) {
  const rows: { y: number; items: PositionedPdfText[] }[] = [];
  const ordered = [...items].sort((a, b) => b.y - a.y);

  for (const item of ordered) {
    const current = rows.at(-1);

    if (current && Math.abs(current.y - item.y) <= 2) {
      current.items.push(item);
    } else {
      rows.push({ y: item.y, items: [item] });
    }
  }

  for (const row of rows) {
    row.items.sort((a, b) => a.x - b.x);
  }

  return rows;
}
export function alignPdfTableRow(
  headers: readonly PositionedPdfText[],
  items: readonly PositionedPdfText[],
) {
  const cells = headers.map(header => ({
    header,
    parts: [] as PositionedPdfText[],
  }));
  const unassigned: PositionedPdfText[] = [];

  for (const item of items) {
    const matches = cells.filter(({ header }) =>
      item.x < header.x + header.width && header.x < item.x + item.width
    );

    if (matches.length === 1) {
      matches[0]!.parts.push(item);
    } else {
      unassigned.push(item);
    }
  }

  return { cells, unassigned };
}
export function suggestPdfColumnGroups(
  headers: readonly PositionedPdfText[],
  parents: readonly PositionedPdfText[],
  firstLabel: string,
) {
  const label = (text: string) => text.normalize("NFKC").trim().replace(/\s+/gu, " ");
  const result = headers.map(header => ({ header, parent: null as PositionedPdfText | null }));
  const first = label(firstLabel);
  const starts = headers.flatMap((h, i) => label(h.text) === first ? [i] : []);
  if (starts.length < 2) return result;

  for (const [k, start] of starts.entries()) {
    const group = [];
    const seen = new Set<string>();
    for (const cell of result.slice(start, starts[k + 1])) {
      const name = label(cell.header.text);
      if (seen.has(name)) break;
      seen.add(name);
      group.push(cell);
    }

    const left = Math.min(...group.map(c => c.header.x));
    const right = Math.max(...group.map(c => c.header.x + c.header.width));
    const matches = parents.filter(p => {
      const center = p.x + p.width / 2;
      return center >= left && center <= right;
    });

    if (matches.length === 1) {
      for (const cell of group) cell.parent = matches[0]!;
    }
  }
  return result;
}
export function mapPdfTableBody(
  rows: ReturnType<typeof groupPdfTextRows>,
  columns: ReturnType<typeof suggestPdfColumnGroups>,
) {
  const headers = columns.map(column => column.header);
  if (!headers.length) throw new Error("Table headers are required.");

  const left = Math.min(...headers.map(h => h.x));
  const right = Math.max(...headers.map(h => h.x + h.width));
  let headingY: number | null = null;
  let labelPair: { detail: PositionedPdfText; group: PositionedPdfText } | null = null;
  return rows.map(row => {
    const { cells, unassigned } = alignPdfTableRow(headers, row.items);
    const labels: PositionedPdfText[] = [];
    const unresolved: PositionedPdfText[] = [];

    for (const item of unassigned) {
      if (item.x + item.width <= left || item.x >= right) labels.push(item);
      else unresolved.push(item);
    }

    const values = cells.map(cell => cell.parts);
    if (values.every(parts => parts.length === 0)) {
      headingY = labels.length === 1 && !unresolved.length ? row.y : null;
    }

    let inheritedLabel: PositionedPdfText | null = null;
    const [a, b] = labels;

    if (unresolved.length || !values.some(parts => parts.length)) {
      labelPair = null;
    } else if (labels.length === 2 && a.x + a.width <= b.x) {
      if (a.x >= right) labelPair = { detail: a, group: b };
      else if (b.x + b.width <= left) labelPair = { detail: b, group: a };
      else labelPair = null;
    } else if (labels.length === 1 && labelPair) {
      const overlaps = (other: PositionedPdfText) =>
        a.x < other.x + other.width && other.x < a.x + a.width;

      if (overlaps(labelPair.detail) && !overlaps(labelPair.group)) {
        inheritedLabel = labelPair.group;
      } else {
        labelPair = null;
      }
    } else {
      labelPair = null;
    }

    return { y: row.y, headingY, labels, inheritedLabel, values, unresolved };
  });
}
export function findPdfTableRanges(rows: ReturnType<typeof groupPdfTextRows>) {
  const ranges: { headerRow: number; lastRow: number }[] = [];
  const number = /^[+−-]?\p{Nd}+(?:[.,٬٫]\p{Nd}+)*[%٪]?$/u;

  for (let i = 0; i < rows.length - 1; i++) {
    const headers = rows[i].items;
    if (headers.length < 2 || headers.every(h => number.test(h.text.trim()))) continue;

    const left = Math.min(...headers.map(h => h.x));
    const right = Math.max(...headers.map(h => h.x + h.width));
    let end = i;
    let dataRows = 0;

    for (let j = i + 1; j < rows.length; j++) {
      const row = rows[j];
      const previous = rows[j - 1];
      const height = Math.max(...previous.items.map(item => item.height));
      if (previous.y - row.y > 3 * height) break;

      const { cells } = alignPdfTableRow(headers, row.items);
      const hits = cells.filter(cell =>
        cell.parts.length === 1 && number.test(cell.parts[0].text.trim())
      );

      if (hits.length >= 2) {
        end = j;
        dataRows++;
      } else {
        // Allow one section heading between data rows.
        const [item] = row.items;
        if (j !== end + 1 || row.items.length !== 1 ||
            !(item.x + item.width <= left || item.x >= right)) break;
      }
    }

    if (dataRows >= 2) {
      ranges.push({ headerRow: i + 1, lastRow: end + 1 });
      i = end;
    }
  }
  return ranges;
}

function findExtraColumnBands(
  rows: ReturnType<typeof mapPdfTableBody>,
  headers: readonly PositionedPdfText[],
) {
  const pieces = rows
    .filter(row => row.values.some(parts => parts.length > 0))
    .flatMap(row => [...row.labels, ...row.unresolved])
    .filter(piece => piece.width > 0 && headers.every(header =>
      piece.x + piece.width <= header.x ||
      header.x + header.width <= piece.x
    ))
    .sort((a, b) => a.x - b.x);

  const bands: { x: number; end: number }[] = [];
  for (const piece of pieces) {
    const end = piece.x + piece.width;
    const last = bands.at(-1);

    if (last && piece.x < last.end) {
      last.end = Math.max(last.end, end);
    } else {
      bands.push({ x: piece.x, end });
    }
  }
  return bands;
}
export function buildNativeTableDraft(
  rows: ReturnType<typeof groupPdfTextRows>,
  range: { headerRow: number; lastRow: number },
  previousEnd = 0,
) {
  const i = range.headerRow - 1;
  const headers = rows[i].items;
  const left = Math.min(...headers.map(h => h.x));
  const right = Math.max(...headers.map(h => h.x + h.width));
  const height = Math.max(...headers.map(h => h.height));

  let parents: PositionedPdfText[] = [];
  for (let j = i - 1; j >= previousEnd && rows[j].y - rows[i].y <= 3 * height; j--) {
    const inside = rows[j].items.filter(h => h.x >= left && h.x + h.width <= right);
    if (!inside.length) continue;
    if (inside.length >= 2) parents = inside;
    break;
  }

  const options: Array<ReturnType<typeof suggestPdfColumnGroups>> = [];
  if (parents.length) {
    for (const reverse of [false, true]) {
      const order = reverse ? [...headers].reverse() : headers;
      const group = suggestPdfColumnGroups(order, parents, order[0].text);
      const used = new Set(group.flatMap(c => c.parent ? [c.parent] : []));
      if (used.size === parents.length) options.push(reverse ? group.reverse() : group);
    }
  }

  const columns = headers.map((header, index) => {
    const parent = options[0]?.[index].parent ?? null;
    return { header, parent: options.every(g => g[index].parent === parent) ? parent : null };
  });

  const body = mapPdfTableBody(rows.slice(range.headerRow, range.lastRow), columns);
  const extraColumns = findExtraColumnBands(body, headers);

  return {
    ...range,
    columns,
    extraColumns,
    rows: body,
  };
}

// Repeated one-letter column captions can trigger the Arabic fragmentation
// heuristic. Trust selectable text only for a complete, unambiguous matrix.
export function hasCompleteNumericTable(items: PositionedPdfText[]) {
  const rows = groupPdfTextRows(items);
  const ranges = findPdfTableRanges(rows);
  if (ranges.length !== 1) return false;
  const range = ranges[0];
  const draft = buildNativeTableDraft(rows, range);
  if (draft.columns.length < 3) return false;
  const prose = [...rows.slice(0, range.headerRow - 1), ...rows.slice(range.lastRow)]
    .flatMap(row => row.items.map(item => item.text));
  const labels = new Set<string>();
  let count = 0;
  for (const row of draft.rows) {
    if (row.unresolved.length) return false;
    for (const label of row.labels) labels.add(label.text);
    if (row.headingY === row.y) continue;
    if (!row.values.every(cell => cell.length === 1 && /^\p{Nd}+$/u.test(cell[0].text.trim()))) return false;
    count++;
  }
  // Ignore repeated short labels in this check only. Preserve the source text.
  return count >= 4 && !fragmentedArabic([...prose, ...labels].join(" "));
}
