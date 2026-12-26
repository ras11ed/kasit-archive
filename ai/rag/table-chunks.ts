import { expandAnalyticsTable } from '../processing/src/analytics-facts.ts';
import { TABLE_PREFIX } from '../processing/src/index-document-types.ts';
import { sheetLayout, studyYear, tableLayout, type TableLayout } from '../analytics/table-layout.ts';
import { parseCount } from '../analytics/extract-records.ts';
import { proseChunks } from './prose.ts';

const limit = 800;
type Part = { prose: string } | { chunks: string[] };

// Repeat a bounded identifying prefix when a wide row needs multiple chunks.
// Only a single oversized field ever needs the ordinary text splitter.
function pack(fields: string[], label: string, separator: string) {
  const chunks: string[] = [];
  if (label.length > 240 && label.length + fields.join(separator).length > limit) {
    chunks.push(...proseChunks(label));
    label = '';
  }
  let body = '';
  for (const field of fields) {
    if (body && label.length + body.length + separator.length + field.length > limit) {
      chunks.push(label + body);
      body = '';
    }
    if (label.length + field.length > limit) {
      chunks.push(...proseChunks(label + field));
    } else {
      body += (body ? separator : '') + field;
    }
  }
  if (body) chunks.push(label + body);
  return chunks;
}

function describe(label: string) {
  const n = studyYear(label);
  if (n && /^س\s*\p{Nd}+$/u.test(label)) return 'السنة ' + n;
  return label === 'مج' ? 'المجموع' : label;
}

export function tableChunks(layout: TableLayout, caption: string) {
  // "س 1" can also mean "question 1". Expand it only under an academic header.
  const headers = layout.headers.map((path) =>
    layout.detachedHeader || path.some((s) => /بكالوريوس|ماجستير|دكتورا|دبلوم|\b(bachelor|master|doctorate|diploma)\b/i.test(s))
      ? path.map(describe)
      : path,
  );
  const paths = headers.map((path) => path.join(' / '));
  const seen = new Set<string>(),
    duplicates = new Set<string>();
  for (const path of paths) {
    if (seen.has(path)) duplicates.add(path);
    seen.add(path);
  }
  const title = caption ? caption + ' · ' : '';
  const output: string[] = [];
  for (let i = 0; i < layout.rows.length; i++) {
    const row = layout.rows[i];
    const band = row.genderColumn ? layout.rows.slice(i, i + 3) : undefined;
    const values = band?.map((line) => new Map(line.cells.map((c) => [c.column, c.value])));
    const keys: string[] = [],
      fields: string[] = [];
    let lastParent = '';
    for (const { column, value, columnSpan, rowSpan, origin } of row.cells) {
      if (column === row.genderColumn) continue;
      const path = paths[column - 1];
      let label = !path || duplicates.has(path) ? (path ? path + ' ' : '') + '[' + column + ']' : path;
      if (columnSpan) {
        const covered = headers.slice(column - 1, column - 1 + columnSpan);
        const shared = [...covered[0]];
        for (const path of covered) {
          const mismatch = shared.findIndex((name, i) => name !== path[i]);
          if (mismatch >= 0) shared.length = mismatch;
        }
        label = [...shared, 'أعمدة مدمجة ' + column + '–' + (column + columnSpan - 1)].join(' / ');
      }
      if (rowSpan && origin && /\p{N}/u.test(value))
        label += ' (صفوف مدمجة ' + origin[0] + '–' + (origin[0] + rowSpan - 1) + ')';
      const isName = /\p{L}/u.test(value) && !/\p{N}/u.test(value) && value.length <= 65;
      if (values && typeof parseCount(value) === 'number') {
        const female = values[1].get(column),
          sum = values[2].get(column);
        const at = label.lastIndexOf(' / ');
        const parent = at < 0 ? '' : label.slice(0, at);
        const leaf = at < 0 ? label : label.slice(at + 3);
        const detail = leaf + ': ' + sum + ' (ذكور ' + value + '، إناث ' + female + ')';
        // Keep sibling measures together, with their parent header on every fragment.
        if (parent && parent === lastParent && fields[fields.length - 1].length + detail.length < 480) {
          fields[fields.length - 1] += '، ' + detail;
        } else {
          fields.push(parent ? parent + ' / ' + detail : detail);
        }
        lastParent = parent;
      } else if (isName && keys.length < 3) keys.push(label + ': ' + value);
      else fields.push(label + ': ' + value);
    }
    const context = [row.group, ...keys].filter(Boolean).join(' · ');
    const range = band ? 'صفوف ' + row.row + '–' + band[2].row : 'صف ' + row.row;
    const label = title + range + (context ? ' · ' + context : '');
    if (!fields.length) output.push(...proseChunks(label));
    else output.push(...pack(fields, label + '\n', ' | '));
    if (band) i += 2;
  }
  return output;
}

function sheetChunks(text: string) {
  const records = text.split(/\n\n(?=(?:CSV table|Worksheet): )/);
  const rows = records.map((record) => {
    const [, number, ...lines] = record.split('\n');
    const rowNumber = Number(/^(?:Record|Row): (\d+)$/.exec(number)?.[1]);
    const cells = lines.flatMap((line) => {
      const match =
        /^([A-Z]+\d+): ("(?:[^"\\]|\\.)*")(?:; formula="(?:[^"\\]|\\.)*")?(?:; mergedWith=([A-Z]+\d+))?$/.exec(
          line,
        );
      return match ? [{ address: match[1], text: JSON.parse(match[2]) as string, mergeMaster: match[3] }] : [];
    });
    return { rowNumber, cells };
  });
  if (rows.some((row) => !row.rowNumber || !row.cells.length)) return;
  const layout = sheetLayout(rows);
  // Keep the original address lines for exact lookups and legacy CSV recovery.
  const firstData = layout?.rows[0]?.row ?? 0;
  const headings = new Map<string, string>();
  layout?.headers.forEach((path, i) => {
    let col = '';
    for (let n = i + 1; n; n = Math.floor((n - 1) / 26)) col = String.fromCharCode(65 + ((n - 1) % 26)) + col;
    if (path.length) headings.set(col, col + '=' + path.join(' / '));
  });
  const labels = [...headings.values()].join(' | ');
  const chunks: string[] = [];
  let current = '';
  for (const [i, record] of records.entries()) {
    if (labels.length < 220 && current && current.length + record.length + 2 <= limit) {
      current += '\n\n' + record;
      continue;
    }
    if (current) chunks.push(current);
    const context = rows[i].rowNumber >= firstData && labels && labels.length < 220 ? labels + '\n' : '';
    const [title, number, ...fields] = record.split('\n');
    // Wide sheets need per-column context when repeating the whole key is impractical.
    if (layout && rows[i].rowNumber >= firstData && labels.length >= 220) {
      for (let j = 0; j < fields.length; j++) {
        const col = /^([A-Z]+)\d+: /.exec(fields[j])?.[1];
        if (col && headings.has(col)) fields[j] = headings.get(col) + '\n' + fields[j];
      }
    }
    const parts = pack(fields, title + '\n' + number + '\n' + context, '\n');
    current = parts.pop() ?? '';
    chunks.push(...parts);
  }
  if (current) chunks.push(current);
  return chunks;
}

export function sectionParts(raw: string, fileName: string): Part[] {
  const text = raw.trim();
  if (/\.(csv|xlsx)$/i.test(fileName) && /^(CSV table|Worksheet): /.test(text)) {
    try {
      const chunks = sheetChunks(text);
      if (chunks?.length) return [{ chunks }];
    } catch {
      /* Keep the original source if a legacy export cannot be parsed. */
    }
    return [{ prose: text }];
  }
  const parts: Part[] = [];
  // Only recognize the exact two-line representation produced by tableToText.
  const blocks = text.split('\n\n');
  const headings: string[] = [];
  let prose: string[] = [];
  for (const block of blocks) {
    if (block.startsWith(TABLE_PREFIX + '\n')) {
      try {
        const table = JSON.parse(block.slice(TABLE_PREFIX.length + 1));
        const grid = expandAnalyticsTable(table);
        const layout = tableLayout(grid, prose.slice(-2).join('\n'));
        if (layout && typeof table.caption === 'string') {
          const title = [...new Set([...headings, table.caption].filter(Boolean))].join(' / ');
          const chunks = tableChunks(layout, title);
          if (prose.length) parts.push({ prose: prose.join('\n\n') });
          parts.push({ chunks });
          prose = [];
          continue;
        }
      } catch {
        /* Preserve nested, unsupported or malformed tables verbatim. */
      }
    }
    // Keep the heading hierarchy within this section. A sibling replaces its predecessor.
    for (const match of block.matchAll(/^(#{1,6})[ \t]+(.+)$/gm)) {
      headings.length = match[1].length - 1;
      headings.push(match[2].trim());
    }
    prose.push(block);
  }
  if (prose.length) parts.push({ prose: prose.join('\n\n') });
  return parts;
}
