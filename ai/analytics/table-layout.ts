import { genderOf, normalize, parseCount } from './extract-records.ts';

type Cell = {
  text: string;
  isHeader?: boolean;
  sourceRowNumber?: number;
  sourceColumnNumber?: number;
  columnSpan?: number;
  rowSpan?: number;
};
type Grid = (Cell | null)[][];
export type TableLayout = {
  headers: string[][];
  detachedHeader?: string;
  rows: {
    row: number;
    group?: string;
    genderColumn?: number;
    cells: { column: number; value: string; origin?: [number, number]; columnSpan?: number; rowSpan?: number }[];
  }[];
};

// Resolve Arabic presentation forms without changing superscripts, units or IDs.
const clean = (s: string) => s.replace(/[\uFB50-\uFDFF\uFE70-\uFEFF]+/gu, (v) => v.normalize('NFKC')).trim();
export interface StructuredTable extends TableLayout {
  metric: 'table_layout_v1';
  id: string;
  documentId: string;
  fileName: string;
  location: string;
  caption: string;
}

export const studyYear = (label: string) => /^(?:س|سنه|year|yr)\s*([1-9]\d?)$/i.exec(normalize(label))?.[1];
const gender = (s: string) => genderOf(s.replace(/\s/g, ''));
const total = (s: string) => genderOf(s) === 'total';
// Header detection also applies to decimals and percentages, not just student counts.
const numeric = (s: string) => /^[+−-]?\p{Nd}+(?:[.,٬٫]\p{Nd}+)*\s*[%٪]?$/u.test(s.trim());
const yearGroup = (c: Cell) => (c.columnSpan ?? 1) > 1 && /^(19|20)\d{2}$/.test(normalize(c.text));

// PDF extraction sometimes leaves the upper header in the paragraph above
// the grid. Only bind it when complete, ordered year runs match the labels.
function detachedHeaders(headers: string[][], context: string) {
  const labels = headers.map((path) => path.at(-1) ?? '');
  const runs: number[][] = [];
  for (let c = 0; c < labels.length; c++) {
    if (!studyYear(labels[c])) continue;
    const run = [c];
    while (Number(studyYear(labels[c])) > 1) {
      if (Number(studyYear(labels[c + 1] ?? '')) !== Number(studyYear(labels[c])) - 1) return;
      run.push(++c);
    }
    runs.push(run);
  }
  if (!runs.length || labels.some((label) => label && !studyYear(label) && !total(label))) return;
  const degree =
    /(?:ال)?(?:بكالوريوس|ماجستير|دكتورا[هة]|دبلوم(?: د\. عليا| (?:ال)?مهني)?)|\b(?:bachelor|master|doctorate|diploma)\b/gi;
  const candidates = clean(context)
    .split(/\n+/)
    .map((line) => line.replace(/^#{1,6}\s+/, ''))
    .filter((line) => !line.replace(degree, '').trim())
    .map((line) => line.match(degree) ?? [])
    .filter((names) => names.length === runs.length && new Set(names).size === names.length);
  if (candidates.length !== 1 || !runs.some((run) => run.length > 1)) return;
  runs.forEach((run, i) => {
    const preceding = run[0] - 1;
    if (total(labels[preceding] ?? '') && preceding > 0) run.unshift(preceding);
    for (const c of run) headers[c].unshift(candidates[0][i]);
  });
  return candidates[0].join(' ');
}

// Preserve cell coordinates even when column names are empty or repeated.
// A number spanning multiple columns is one observation, not multiple counts.
export function tableLayout(grid: Grid, context = '', rowNumbers?: number[]): TableLayout | undefined {
  const width = grid.reduce((n, row) => Math.max(n, row.length), 0);
  if (!width || grid.length * width > 100_000) return;
  let depth = 0;
  while (
    depth < grid.length &&
    grid[depth].some((c) => c?.isHeader) &&
    grid[depth].every((c) => !c?.text.trim() || c.isHeader)
  )
    depth++;
  // Without explicit headers infer at most one label row, plus verified
  // merged tiers. Never consume intermediate text-only data rows as headers.
  if (!depth) {
    const first = grid.findIndex((row) => row.filter((c) => c?.text.trim()).length > 1);
    if (
      first >= 0 &&
      first < 5 &&
      grid.slice(0, first).every((row) => row.every((c) => !c || !numeric(c.text)))
    ) {
      let last = first;
      while (last < grid.length - 1 && grid[last].some((c) => (c?.columnSpan ?? 1) > 1)) last++;
      const labels = grid.slice(first, last + 1);
      if (
        labels.every(
          (row) =>
            row.some((c) => c && (/\p{L}/u.test(c.text) || yearGroup(c))) &&
            row.every((c) => !c || !numeric(c.text) || yearGroup(c)),
        ) &&
        grid.slice(last + 1).some((row) => row.some((c) => c && numeric(c.text)))
      )
        depth = last + 1;
    }
  }
  if (depth === grid.length) depth = 0;
  const headers = Array.from({ length: width }, (_, c) => {
    const path: string[] = [];
    for (let r = 0; r < depth; r++) {
      const label = clean(grid[r][c]?.text ?? '');
      if (label && label !== path.at(-1)) path.push(label);
    }
    return path;
  });
  const detachedHeader = depth === 1 ? detachedHeaders(headers, context) : undefined;
  const rows: TableLayout['rows'] = [];
  let group: string | undefined;
  for (let r = depth; r < grid.length; r++) {
    const cells: TableLayout['rows'][number]['cells'] = [];
    const seen = new Set<string>();
    grid[r].forEach((cell, c) => {
      if (!cell) return;
      const value = clean(cell.text);
      if (!value) return;
      const row = rowNumbers?.[r] ?? r + 1;
      const sr = cell.sourceRowNumber ?? row,
        sc = cell.sourceColumnNumber ?? c + 1;
      const key = sr + '/' + sc;
      if (seen.has(key)) return;
      seen.add(key);
      const { columnSpan = 1, rowSpan = 1 } = cell;
      const merged = sr !== row || sc !== c + 1 || columnSpan > 1 || rowSpan > 1;
      if (sr !== row && /\p{N}/u.test(value) && !(cell.isHeader && /\p{L}/u.test(value))) return;
      cells.push({
        column: c + 1,
        value,
        ...(merged ? { origin: [sr, sc] as [number, number] } : {}),
        ...(columnSpan > 1 ? { columnSpan } : {}),
        ...(rowSpan > 1 ? { rowSpan } : {}),
      });
    });
    if (!cells.length) {
      group = undefined;
      continue;
    }
    if (
      cells.length === 1 &&
      (!headers[cells[0].column - 1].length || cells[0].columnSpan === width) &&
      /\p{L}/u.test(cells[0].value)
    ) {
      const label = cells[0].value;
      const subtotal = /^(مجموع القسم|department total)$/i;
      group =
        group && !subtotal.test(group.split(' · ')[0]) && subtotal.test(label) ? label + ' · ' + group : label;
    }
    rows.push({ row: rowNumbers?.[r] ?? r + 1, group, cells });
  }
  // Bind neighbouring gender rows only if every numeric column reconciles.
  for (let i = 0; i + 2 < rows.length; i++) {
    const [a, b, t] = rows.slice(i, i + 3);
    if (b.row !== a.row + 1 || t.row !== a.row + 2 || a.group !== b.group || a.group !== t.group) continue;
    if ([a, b, t].some((line) => line.cells.some((c) => c.columnSpan && /\p{N}/u.test(c.value)))) continue;
    const g = a.cells.find((x) => gender(x.value) === 'male')?.column;
    if (!g) continue;
    const female = new Map(b.cells.map((x) => [x.column, x.value]));
    const sums = new Map(t.cells.map((x) => [x.column, x.value]));
    if (gender(female.get(g) ?? '') !== 'female' || !total(sums.get(g) ?? '')) continue;
    const names = a.cells.filter((x) => x.column !== g && /\p{L}/u.test(x.value));
    const nums = a.cells.filter((x) => typeof parseCount(x.value) === 'number');
    if (
      names.length > 1 ||
      (!names.length && !a.group) ||
      !nums.length ||
      nums.length + names.length + 1 !== a.cells.length
    )
      continue;
    const name = names[0];
    if (
      [female, sums].some((line) => {
        const label = name && line.get(name.column);
        return (label && label !== name.value) || line.size !== nums.length + 1 + (label ? 1 : 0);
      })
    )
      continue;
    if (
      !nums.every((x) => {
        const f = parseCount(female.get(x.column) ?? '');
        const sum = parseCount(sums.get(x.column) ?? '');
        return typeof f === 'number' && parseCount(x.value)! + f === sum;
      })
    )
      continue;
    if (name)
      for (const line of [b, t]) {
        if (!line.cells.some((x) => x.column === name.column))
          line.cells.push({ ...name, origin: [a.row, name.column] });
      }
    a.genderColumn = g;
  }
  return rows.length ? { headers, rows, detachedHeader } : undefined;
}

type SheetRow = { rowNumber: number; cells: { address: string; text: string; mergeMaster?: string | null }[] };
export function columnOf(address: string) {
  let column = 0;
  for (const letter of address.replace(/\d+$/, '')) column = column * 26 + letter.charCodeAt(0) - 64;
  if (column < 1 || column > 16384) throw new Error('Invalid worksheet column.');
  return column;
}

export function sheetLayout(rows: SheetRow[]) {
  const originals = new Map(rows.flatMap((row) => row.cells.map((cell) => [cell.address, cell.text] as const)));
  const spans = new Map<string, { columnSpan: number; rowSpan: number }>();
  for (const { rowNumber, cells } of rows)
    for (const { address, mergeMaster } of cells) {
      if (!mergeMaster || mergeMaster === address) continue;
      if (columnOf(address) < columnOf(mergeMaster) || rowNumber < Number(mergeMaster.replace(/^[A-Z]+/, '')))
        return;
      const span = spans.get(mergeMaster) ?? { columnSpan: 1, rowSpan: 1 };
      span.columnSpan = Math.max(span.columnSpan, columnOf(address) - columnOf(mergeMaster) + 1);
      span.rowSpan = Math.max(span.rowSpan, rowNumber - Number(mergeMaster.replace(/^[A-Z]+/, '')) + 1);
      spans.set(mergeMaster, span);
    }
  const grid: Grid = [];
  for (const row of rows) {
    const line: Grid[number] = [];
    for (const cell of row.cells) {
      const c = columnOf(cell.address);
      if (c * rows.length > 100_000) return;
      const source = cell.mergeMaster || cell.address;
      const text = originals.get(source);
      if (text === undefined || (cell.text && text !== cell.text)) return;
      line[c - 1] = {
        text,
        ...spans.get(source),
        sourceColumnNumber: columnOf(source),
        sourceRowNumber: Number(source.replace(/^[A-Z]+/, '')),
      };
    }
    grid.push(line);
  }
  return tableLayout(
    grid,
    '',
    rows.map((row) => row.rowNumber),
  );
}
