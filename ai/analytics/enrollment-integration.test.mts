import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { PGlite, type Transaction } from '@electric-sql/pglite';
import { neon, neonConfig } from '@neondatabase/serverless';
import { processAndSaveFile } from '../processing/src/process-and-save.ts';
import { completeStoredReview } from '../processing/src/accept-document-cli.ts';
import { readAnalytics, saveRecords, loadRecords } from './records-store.ts';
import { withSheetContext } from '../rag/search-documents.ts';
import { isSearchQuery } from '../rag/search-tool.ts';
import { enrollmentTable } from './enrollment-table.ts';
import { answerFromEnrollment, enrollmentAnswer } from './enrollment-csv.ts';

const first = '11111111-1111-4111-8111-111111111111';
const second = '22222222-2222-4222-8222-222222222222';
const ask = 'اعطيني إحصائية لجميع التخصصات وعددهم';
test('new CSV and Excel through extraction, approval, analytics storage and scoped answers', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'enrollment-'));
  const pg = new PGlite();
  const old = neonConfig.fetchFunction;
  t.after(async () => {
    neonConfig.fetchFunction = old;
    await pg.close();
    await rm(dir, { recursive: true, force: true });
  });
  await pg.exec(
    'CREATE TABLE analytics_records(document_id uuid,record_id text,record jsonb,PRIMARY KEY(document_id,record_id))',
  );
  async function run(tx: Transaction, q: { query: string; params: string[] }) {
    const res = await tx.query<unknown[]>(q.query, q.params, { rowMode: 'array' });
    return {
      fields: res.fields,
      rows: res.rows.map((row) => row.map((v) => (typeof v === 'object' ? JSON.stringify(v) : String(v)))),
    };
  }
  neonConfig.fetchFunction = async (_url: unknown, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    return Response.json(
      await pg.transaction(async (tx) => {
        if (!body.queries) return run(tx, body);
        const results = [];
        for (const q of body.queries) results.push(await run(tx, q));
        return { results };
      }),
    );
  };
  const sql = neon('postgresql://test:test@localhost.invalid/test');
  const upload = async (documentId: string, fileName: string, data: Buffer) => {
    const { saved } = await processAndSaveFile(
      { documentId, fileName, data },
      {
        limits: {
          maxFileBytes: 1e6,
          maxPages: 5,
          maxImagePixels: 1e6,
          docx: { maxImages: 1, maxTotalImageBytes: 1e6 },
          xlsx: { maxSheets: 5, maxRowsPerSheet: 100, maxColumnsPerSheet: 20, maxCells: 1000 },
        },
      },
      dir,
    );
    const approved = await completeStoredReview(saved.outputDirectory, { reviewerName: 'Reviewer' });
    const { records, enrollment, structured } = await readAnalytics(approved.acceptedPath);
    assert.equal(enrollment.length, 1);
    assert.equal(structured.length, 1);
    await saveRecords(sql, documentId, [...records, ...enrollment, ...structured]);
    const layouts = await pg.query("SELECT record FROM analytics_records WHERE document_id=$1 AND record->>'metric'='table_layout_v1'", [documentId]);
    assert.equal(layouts.rows.length, 1);
    assert.deepEqual(layouts.rows[0], {record: JSON.parse(JSON.stringify(structured[0]))});
    assert.equal((await loadRecords(sql, [documentId])).length, records.length);
  };
  await upload(
    first,
    'new-report.csv',
    Buffer.from(
      'إناث,اسم التخصص,ذكور,عدد الطلبة,تاريخ التقرير\n٥,الروبوتات,٢,٧,2025-11-22\n0,البرمجة,3,3,2025-11-22',
    ),
  );
  const excel = createRequire(new URL('../processing/package.json', import.meta.url))('exceljs');
  const book = new excel.Workbook();
  const sheet = book.addWorksheet('Enrollment');
  sheet.addRows([
    ['Annual student report'],
    ['Student Count', 'Program', 'Year'],
    ['1,203', 'Robotics', '2026'],
    ['0', 'Networks', '2026'],
  ]);
  await upload(second, 'data.xlsx', Buffer.from(await book.xlsx.writeBuffer()));
  const a = await answerFromEnrollment(sql, ask, [first]);
  assert.match(a!.answer, /\*\*10\*\*/);
  assert.equal(a!.sources[0].documentId, first);
  const b = await answerFromEnrollment(sql, 'How many students in Robotics?', [second]);
  assert.match(b!.answer, /\*\*1203\*\*/);
  assert.match(b!.sources[0].location, /Enrollment.*A3/);
  assert.equal((await answerFromEnrollment(sql, ask, [first, second]))?.status, 'insufficient_evidence');
  assert.equal(
    (await answerFromEnrollment(sql, ask + ' في 2025', [first, second]))?.sources[0].documentId,
    first,
  );
  assert.equal(
    (await answerFromEnrollment(sql, 'عدد طلاب البرمجة في 2022', [first]))?.status,
    'insufficient_evidence',
  );
  assert.equal(await answerFromEnrollment(sql, 'How many students in Robotics?', [first]), undefined);
});
test('approved page grids: incomplete values, contradictory totals, unrelated populations and periods', () => {
  const grid = [
    ['التخصص', 'عدد الطلاب', 'ذكور', 'إناث'],
    ['الحوسبة', '10', '4', '6'],
  ];
  const table = {
    grid,
    caption: '',
    text: '',
    heading: '',
    fileName: 'test.pdf',
    approved: true,
    tableId: 'p1',
    documentId: first,
    page: 1,
    location: 'صفحة 1',
  };
  assert.equal(enrollmentTable({ ...table, approved: false }), undefined);
  assert.equal(enrollmentTable({ ...table, heading: 'أعداد الخريجين' }), undefined);
  for (const number of ['', '7', '-1', '1.5']) {
    const parsed = enrollmentTable({ ...table, grid: [grid[0], ['الحوسبة', number, '4', '6']] });
    assert.equal(enrollmentAnswer(ask, [], [first], [parsed!])?.status, 'insufficient_evidence');
  }
  assert.equal(enrollmentAnswer(ask, [], [first], [enrollmentTable(table)!])?.status, 'answered');
});
test('retrieval keeps only sheet opening context and rejects model-supplied scope', () => {
  const opening = 'Worksheet: Sample\nRow: 1\nA1: "Header"\n\nWorksheet: Sample\nRow: 2\nA2: "other"';
  const text = withSheetContext('A50: "value"', opening);
  assert.ok(text.includes('Header') && text.includes('value') && !text.includes('other'));
  assert.equal(withSheetContext('document text', 'plain text'), 'document text');
  assert.equal(isSearchQuery({ query: 'بحث' }), true);
  assert.equal(isSearchQuery({ query: 'بحث', documentIds: ['other'] }), false);
  assert.equal(isSearchQuery({ query: '  ' }), false);
});
