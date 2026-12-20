import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { processAndSaveFile } from '../processing/src/process-and-save.ts';
import { completeStoredReview } from '../processing/src/accept-document-cli.ts';
import { answerFromStatistics } from './agent.ts';
import { extractMetricRecords, type StatisticsTable } from './extract-records.ts';
import { readMetricRecords, withoutCopies } from './records-store.ts';
import { getStatistics } from './statistics.ts';

const table = (grid: string[][], overrides: Partial<StatisticsTable> = {}): StatisticsTable => ({
  tableId: 'page-3:table-1', documentId: 'doc', fileName: 'تقرير.pdf', page: 3, location: 'صفحة 3', approved: true,
  caption: 'أعداد الطلبة بتاريخ 2026/3/29', heading: '', text: '', grid, ...overrides,
});
const values = (tables: StatisticsTable[]) => extractMetricRecords(tables).map(r => [r.department, r.degree, r.gender, r.value]);
const simple = [['القسم', 'ذكور', 'إناث', 'المجموع'], ['قسم علم الحاسوب', '١٢٠', '80', '200'], ['الذكاء الاصطناعي', '1,050', '60', '1,110'], ['المجموع', '1170', '140', '1310']];

test('REG_STAT04 uses verified department subtotals and rejects incomplete or contradictory reports', async () => {
  const blank = (label = '') => [...Array(19).fill(''), label];
  const counts = (n: number, major = '') => ['ذ كور', 'إناث', 'المجموع'].map((gender, i) =>
    [String(i === 2 ? 2*n : n), ...Array(17).fill(''), gender, i ? '' : major]);
  const header = ['مج', ...Array(19).fill('')];
  const group = (name: string) => [blank(name), ...counts(1, 'برنامج'), blank(), ...counts(1)];
  const text = 'REG_STAT04 الطلبة المسجلين كلية الملك عبدالله الثاني لتكنولوجيا المعلومات 2026/03/29 مجموع القسم ';
  const first = table([header, ...group('علم الحاسوب'), ...group('أنظمة المعلومات الحاسوبية'), ...group('تكنولوجيا المعلومات')],
    { page: 1, text: text + 'مجموع القسم مجموع القسم' });
  const last = table([header, blank(), ...counts(2, 'الذكاء الاصطناعي'), ...counts(3, 'علم البيانات'), blank(), ...counts(5), blank(), ...counts(8)],
    { page: 2, text: text + 'الذكاء الاصطناعي مجموع الكلية' });
  const records = extractMetricRecords([first, last]);
  assert.equal(records.length, 8);
  const result = await answerFromStatistics('كم عدد طلاب قسم الذكاء', records, ['doc']);
  assert.equal(result?.steps[0], 'getStatistics');
  assert.match(result!.answer, /المجموع 10 /);
  assert.equal(values([first]).length, 0);
  assert.equal(values([first, { ...last, approved: false }]).length, 0);
  // Native review now keeps the subtotal headings in their source rows.
  const embedded = structuredClone([first, last]);
  for (const page of embedded) page.text = text.replace('مجموع القسم', '');
  for (const row of [5, 13, 21]) embedded[0].grid[row][19] = 'مجموع القسم';
  embedded[1].grid[1][19] = 'الذكاء الاصطناعي';
  embedded[1].grid[8][19] = 'مجموع القسم';
  embedded[1].grid[12][19] = 'مجموع الكلية';
  assert.deepEqual(values(embedded), values([first, last]));
  embedded[1].grid[8][19] = 'مجموع الكلية';
  assert.equal(values(embedded).length, 0);
  last.grid.at(-1)![0] = '17';
  assert.equal(values([first, last]).length, 0);
});

test('reads gender columns with Arabic digits, totals and the source page', () => {
  const records = extractMetricRecords([table(simple)]);
  assert.deepEqual(records.map(r => [r.department, r.gender, r.value]), [
    ['علم الحاسوب', 'male', 120], ['علم الحاسوب', 'female', 80], ['الذكاء الاصطناعي', 'male', 1050], ['الذكاء الاصطناعي', 'female', 60]]);
  assert.deepEqual([records[0].snapshot, records[0].degree, records[0].page, records[0].approved], ['2026-03-29', 'all', 3, true]);
  assert.equal(new Set(records.map(r => r.id)).size, 4);
});

test('reads gender rows and only the total column, not single study years', () => {
  const grid = [['التخصص / الجنس', 'التخصص / الجنس', 'البرنامج', 'البرنامج', 'مج'], ['التخصص / الجنس', 'التخصص / الجنس', 'س 1', 'س 2', 'مج'],
    ['قسم أ', 'ذكور', '150', '455', '605'], ['', 'إناث', '0', '', '10'], ['', 'مجموع', '150', '455', '615'],
    ['قسم ب', 'إناث', '1', '2', '3'], ['', 'ذكور', '1', '3', '4']];
  assert.deepEqual(values([table(grid)]), [['أ', 'all', 'male', 605], ['أ', 'all', 'female', 10], ['ب', 'all', 'female', 3], ['ب', 'all', 'male', 4]]);
});

test('keeps degrees apart and takes a single degree from the title', () => {
  const grid = [['القسم', 'البكالوريوس', 'البكالوريوس', 'الدكتوراه', 'الدكتوراه', 'المجموع', 'المجموع'], ['القسم', 'ذكور', 'إناث', 'ذكور', 'إناث', 'ذكور', 'إناث'], ['أ', '5', '6', '1', '', '6', '6']];
  assert.deepEqual(values([table(grid)]), [['أ', 'bachelor', 'male', 5], ['أ', 'bachelor', 'female', 6], ['أ', 'doctorate', 'male', 1], ['أ', 'doctorate', 'female', null], ['أ', 'all', 'male', 6], ['أ', 'all', 'female', 6]]);
  const doctorate = { caption: '', heading: 'أعداد طلبة الدكتوراه للعام الجامعي 2025/2024' };
  const records = extractMetricRecords([table(simple, doctorate)]);
  assert.ok(records.length === 4 && records.every(r => r.degree === 'doctorate' && r.snapshot === '2024-2025' && r.academicYear === '2024-2025'));
});

test('yields nothing when the meaning or the arithmetic is unclear', () => {
  const changed = (row: number, column: number, text: string) => simple.map((cells, r) => cells.map((cell, c) => r === row && c === column ? text : cell));
  const refused: [string, StatisticsTable][] = [
    ['row total disagrees', table(changed(1, 1, '121'))],
    ['grand total disagrees', table(changed(3, 3, '1311'))],
    ['unreadable number', table(changed(1, 1, '12O'))],
    ['counts without a department', table(changed(1, 0, ''))],
    ['repeated department', table(changed(2, 0, 'قسم علم الحاسوب'))],
    ['no date', table(simple, { caption: 'أعداد الطلبة' })],
    ['two dates', table(simple, { caption: 'أعداد الطلبة 2026/3/29 و 2025/3/29' })],
    ['graduates', table(simple, { caption: 'أعداد الطلبة الخريجين 2026/3/29' })],
    ['not students', table(simple, { caption: 'أعداد 2026/3/29' })],
    ['degree mentioned elsewhere on the page', table(simple, { text: 'طلبة الماجستير' })],
    ['majors inside departments', table([['القسم', 'التخصص', 'ذكور', 'إناث'], ['أ', 'س', '1', '2']])],
    ['unlabelled degree group', table([['', 'البكالوريوس', '', 'الماجستير', ''], ['القسم', 'ذكور', 'إناث', 'ذكور', 'إناث'], ['أ', '1', '2', '3', '4']])],
  ];
  for (const [reason, input] of refused) assert.deepEqual(values([input]), [], reason);
  const contradicting = table(simple.slice(0, 2).map((row, r) => r ? ['علم الحاسوب', '1', '80', '81'] : row), { tableId: 'page-4:table-1' });
  assert.ok(!values([table(simple), contradicting]).some(([name, , gender]) => name === 'علم الحاسوب' && gender === 'male'));
});

test('copies of one report count once and conflicting reports are refused', () => {
  const records = extractMetricRecords([table(simple)]);
  const copy = records.map(record => ({ ...record, documentId: 'copy' }));
  const query = { snapshot: '2026-03-29', degree: 'all' };
  assert.equal(getStatistics(withoutCopies([...records, ...copy]), query, ['doc', 'copy']).totals.total, 1310);
  assert.throws(() => getStatistics(withoutCopies([...records, { ...copy[0], value: 1 }]), query, ['doc', 'copy']));
});

test('an uploaded and approved file answers count and comparison questions with citations', async context => {
  const root = await mkdtemp(join(tmpdir(), 'kasit-statistics-'));
  context.after(() => rm(root, { recursive: true, force: true }));
  const upload = async (documentId: string, fileName: string, csv: string) => {
    const { saved } = await processAndSaveFile({ documentId, fileName, data: Buffer.from(csv) }, { limits: {
      maxFileBytes: 1e6, maxPages: 5, maxImagePixels: 1e6, docx: { maxImages: 1, maxTotalImageBytes: 1e6 },
      xlsx: { maxSheets: 5, maxRowsPerSheet: 100, maxColumnsPerSheet: 20, maxCells: 1000 } } }, root);
    return readMetricRecords((await completeStoredReview(saved.outputDirectory, { reviewerName: 'Reviewer' })).acceptedPath);
  };
  const records = [
    ...await upload('old', 'students 2025-03-29.csv', 'القسم,ذكور,إناث\nالذكاء الاصطناعي,40,60\n'),
    ...await upload('new', 'students 2026-03-29.csv', 'القسم,ذكور,إناث\nالذكاء الاصطناعي,50,70\n'),
  ];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('Network must not be called'); };
  context.after(() => { globalThis.fetch = originalFetch; });

  const count = await answerFromStatistics('كم عدد طلاب قسم الذكاء الاصطناعي في 2026؟', records, ['old', 'new']);
  assert.match(count!.answer, /ذكور 50، إناث 70، المجموع 120 \[1\]\[2\]/);
  assert.ok(count!.sources.every(source => source.documentId === 'new' && source.fileName === 'students 2026-03-29.csv'));
  const change = await answerFromStatistics('قارن عدد طلاب قسم الذكاء الاصطناعي بين 2025 و 2026', records, ['old', 'new']);
  assert.equal(change?.steps[0], 'compareYears');
  assert.match(change!.answer, /السابق 100، اللاحق 120، الفرق 20، نسبة التغير 20\.00%/);
  assert.equal(await answerFromStatistics('ما شروط القبول؟', [], ['old']), undefined);
});

test('the model sees the conversation, and document questions go to search', async context => {
  const originalFetch = globalThis.fetch;
  const saved = { MISTRAL_API_KEY: process.env.MISTRAL_API_KEY, MISTRAL_MODEL: process.env.MISTRAL_MODEL };
  Object.assign(process.env, { MISTRAL_API_KEY: 'test', MISTRAL_MODEL: 'test-model' });
  context.after(() => {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries(saved)) value === undefined ? delete process.env[key] : process.env[key] = value;
  });
  const reply = (name: string, args: object) => {
    globalThis.fetch = async (_, init) => {
      assert.match(String(init?.body), /سياق سابق/);
      return Response.json({ choices: [{ finish_reason: 'tool_calls', message: { tool_calls: [{ id: 'Abc123456', function: { name, arguments: JSON.stringify(args) } }] } }] });
    };
  };
  const ask = () => answerFromStatistics('وماذا عنه؟', extractMetricRecords([table(simple)]), ['doc'], 'سياق سابق: وماذا عنه؟');
  reply('getStatistics', { snapshot: '2026-03-29', degree: 'all', department: 'علم الحاسوب' });
  assert.match((await ask())!.answer, /المجموع 200/);
  // Two reports: the model may not choose a period the user never mentioned.
  const both = [...extractMetricRecords([table(simple)]), ...extractMetricRecords([table(simple, { caption: 'أعداد الطلبة 2025/3/29' })])];
  assert.match((await answerFromStatistics('كم المجموع؟', both, ['doc'], 'سياق سابق: كم المجموع؟'))!.answer, /2025-03-29، 2026-03-29/);
  assert.equal((await answerFromStatistics('كم المجموع؟', both, ['doc'], 'سياق سابق عن ٢٠٢٦: كم المجموع؟'))!.status, 'answered');
  assert.equal((await answerFromStatistics('كم المجموع في آخر إحصائية؟', both, ['doc'], 'سياق سابق'))!.status, 'answered');
  reply('getStatistics', { snapshot: '2026-03-29', degree: 'all', department: 'قسم غير موجود' });
  assert.equal(await ask(), undefined);
  reply('searchDocuments', {});
  assert.equal(await ask(), undefined);
  reply('clarify', { message: 'أي تاريخ؟' });
  assert.equal((await ask())!.answer, 'أي تاريخ؟');
});
