import type { NeonQueryFunction } from '@neondatabase/serverless';
import { buildGeneralAnalyticsDraft } from '../processing/src/analytics-facts.ts';
import { describeLocation } from '../processing/src/build-index-document.ts';
import { extractContentBlocks, sheetSchema } from '../processing/src/extract-content-blocks.ts';
import { loadAcceptedDocument } from '../processing/src/load-accepted-document.ts';
import { extractMetricRecords, type StatisticsTable } from './extract-records.ts';
import { tableLayout, sheetLayout, columnOf, type StructuredTable } from './table-layout.ts';
import type { MetricRecord } from './statistics.ts';

import { enrollmentTable, type EnrollmentTable } from './enrollment-table.ts';

type Sql = NeonQueryFunction<false, false>;

function sheetGrid(rows: ReturnType<typeof sheetSchema.parse>["rows"]): string[][] {
  return rows.map(row => {
    const cells: string[] = [];
    for (const cell of row.cells) {
      cells[columnOf(cell.address) - 1] = cell.text;
    }
    return Array.from(cells, text => text ?? '');
  });
}

// Reads student counts from the text a reviewer approved. Older automatic approvals are not used.
export async function readAnalytics(acceptedFilePath: string) {
  const document = await loadAcceptedDocument(acceptedFilePath);
  const units = new Map(document.units.map(unit => [unit.unitId, unit]));
  const enrollment: EnrollmentTable[] = [];
  const structured: StructuredTable[] = [];
  const tables = buildGeneralAnalyticsDraft(document).tables.flatMap((table): StatisticsTable[] => {
    const unit = units.get(table.unitId)!;
    if (unit.approval.method !== 'human') return [];
    const { reference } = unit;
    const base = {
      tableId: table.tableId, documentId: document.documentId, fileName: document.source.fileName,
      page: reference.kind === 'pdf_page' ? reference.pageNumber : reference.kind === 'worksheet' ? reference.sheetNumber : 1,
      location: describeLocation(reference), approved: true,
    };
    function keep(layout: ReturnType<typeof tableLayout>, caption: string) {
      if (layout) structured.push({ ...base, metric: 'table_layout_v1', id: 'layout:' + table.tableId, caption, ...layout });
    }
    if (table.format === 'structured_cells') {
      const heading = reference.kind === 'worksheet' ? reference.sheetName : '';
      const { rows } = sheetSchema.parse(table.data);
      keep(sheetLayout(rows), heading);
      const grid = { ...base, caption: '', heading, text: '', grid: sheetGrid(rows) };
      const parsed = enrollmentTable(grid, rows.map(row=>row.rowNumber));
      if (parsed) enrollment.push(parsed);
      return [grid];
    }
    if (!table.grid) return [];
    const blocks = extractContentBlocks(unit);
    const index = blocks.findIndex(block => block.kind === 'table' && table.tableId.endsWith(`:table-${block.tableIndex! + 1}`));
    const heading = blocks.slice(Math.max(0, index - 2), index).filter(block => block.kind === 'text');
    const grid = {
      ...base, caption: (table.data as { caption: string }).caption,
      heading: heading.map(block => block.text).join('\n'),
      text: blocks.filter(block => block.kind === 'text').map(block => block.text).join('\n'),
      grid: table.grid.map(row => row.map(cell => cell?.text ?? '')),
    };
    if (!table.issues.length) {
      keep(tableLayout(table.grid, grid.heading), grid.caption);
      const parsed = enrollmentTable({ ...grid, location: base.location + ' · ' + table.tableId });
      if (parsed) enrollment.push(parsed);
    }
    return [grid];
  });
  return { records: extractMetricRecords(tables), enrollment, structured };
}

export async function readMetricRecords(path: string) {
  return (await readAnalytics(path)).records;
}

export async function saveRecords(sql: Sql, documentId: string, records: readonly (MetricRecord | EnrollmentTable | StructuredTable)[]) {
  await sql.transaction([
    sql`DELETE FROM analytics_records WHERE document_id = ${documentId}::uuid`,
    ...records.map(record => sql`
      INSERT INTO analytics_records (document_id, record_id, record)
      VALUES (${documentId}::uuid, ${record.id}, ${JSON.stringify(record)}::jsonb)
    `),
  ]);
}

export async function loadRecords(sql: Sql, documentIds: readonly string[]): Promise<MetricRecord[]> {
  if (!documentIds.length) return [];
  const rows = await sql`
    SELECT record FROM analytics_records
    WHERE record->>'metric' = 'student_count' AND document_id = ANY(${documentIds as string[]}::uuid[])
    ORDER BY document_id, record_id
  `;
  return withoutCopies(rows.map(row => row.record as MetricRecord));
}

// The same report is often archived more than once. Equal copies of a count are one fact;
// different values are both kept, so getStatistics refuses to choose between them.
export function withoutCopies(records: readonly MetricRecord[]): MetricRecord[] {
  const facts = new Map<string, MetricRecord>();
  for (const record of records) {
    const key = JSON.stringify([record.metric, record.snapshot, record.degree, record.department, record.gender, record.value]);
    if (!facts.has(key)) facts.set(key, record);
  }
  return [...facts.values()];
}

export async function loadStructuredTables(sql: Sql, documentIds: readonly string[]): Promise<StructuredTable[]> {
  if (!documentIds.length) return [];
  const rows = await sql`
    SELECT document_id, record FROM analytics_records
    WHERE record->>'metric' = 'table_layout_v1' AND document_id = ANY(${documentIds as string[]}::uuid[])
    ORDER BY document_id, record_id
  `;
  return rows.flatMap(row => {
    const t = row.record as StructuredTable;
    return t?.metric === 'table_layout_v1' && t.documentId === String(row.document_id) &&
      Array.isArray(t.headers) && Array.isArray(t.rows) ? [t] : [];
  });
}
