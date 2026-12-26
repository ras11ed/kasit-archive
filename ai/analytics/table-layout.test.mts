import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expandAnalyticsTable } from '../processing/src/analytics-facts.ts';
import { tableToData } from '../processing/src/build-index-document.ts';
import { TABLE_PREFIX } from '../processing/src/index-document-types.ts';
import { prepareChunks, prepareSemanticChunks } from '../rag/chunk-document.ts';
import { tableLayout, sheetLayout } from './table-layout.ts';
import { tableChunks } from '../rag/table-chunks.ts';

const layout = (html: string) => tableLayout(expandAnalyticsTable(tableToData(html)))!;
const plain = (rows: string[][], context = '') =>
  tableLayout(
    rows.map((r) => r.map((text) => ({ text }))),
    context,
  )!;
const input = (text: string, fileName = 'test.pdf') => ({
  documentId: 'doc',
  fileName,
  sections: [{ text, location: 'page 2' }],
});
const exported = (html: string) => TABLE_PREFIX + '\n' + JSON.stringify(tableToData(html));

test('bilingual hierarchical headers follow their spans, including row labels shared vertically', async () => {
  const html =
    '<table><caption>إحصائيات</caption><tr><th rowspan="2">المدينة</th><th colspan="2">2025</th></tr>' +
    '<tr><th>Income</th><th>Expenses</th></tr><tr><td rowspan="2">إربد</td><td>٠</td><td>17</td></tr>' +
    '<tr><td>2.5</td><td>36</td></tr></table>';
  const a = layout(html);
  assert.deepEqual(a.headers, [['المدينة'], ['2025', 'Income'], ['2025', 'Expenses']]);
  assert.deepEqual(a.rows[1].cells[0].origin, [3, 1]);
  const chunks = await prepareSemanticChunks(input('مقدمة\n\n' + exported(html) + '\n\nخاتمة'), async () =>
    assert.fail(),
  );
  assert.deepEqual(
    chunks.map((c) => c.chunkIndex),
    [0, 1, 2, 3],
  );
  assert.equal(chunks[0].text, 'مقدمة');
  assert.match(chunks[1].text, /2025 \/ Income: ٠/);
  assert.match(chunks[2].text, /إربد[\s\S]*2025 \/ Expenses: 36/);
  assert.equal(chunks[3].text, 'خاتمة');
  assert.ok(chunks.every((c) => c.location === 'page 2' && !c.text.includes('nestedTables')));
});

test('a merged numeric observation is not assigned to the first column or repeated in other rows', () => {
  const a = layout(
    '<table><tr><th>Major</th><th>Male</th><th>Female</th></tr>' +
      '<tr><td>Law</td><td rowspan="2" colspan="2">42</td></tr><tr><td>IT</td></tr></table>',
  );
  const text = tableChunks(a, '').join('\n');
  assert.equal(text.match(/42/g)?.length, 1);
  assert.doesNotMatch(text, /Male: 42/);
  assert.match(text, /مدمجة/);
  assert.match(text, /IT/);
});

test('untagged annual headings remain above decimal and percentage rows', () => {
  const a = layout(
    '<table><tr><td rowspan="2">Branch</td><td colspan="2">٢٠٢٥</td></tr>' +
      '<tr><td>Income</td><td>Margin</td></tr><tr><td>East</td><td>21.4</td><td>١٢٫٥٪</td></tr></table>',
  );
  assert.deepEqual(a.headers, [['Branch'], ['٢٠٢٥', 'Income'], ['٢٠٢٥', 'Margin']]);
  assert.match(tableChunks(a, '')[0], /٢٠٢٥ \/ Margin: ١٢٫٥٪/);
  const b = plain([['East', '15.3%'], ['West', '21']]);
  assert.equal(b.rows[0].cells[1].value, '15.3%');
});

test('merged observations retain their common parent, section and alphanumeric row header', () => {
  const a = layout(
    '<table><tr><th rowspan="2">Project</th><th colspan="2">Cost</th></tr>' +
      '<tr><th>Fixed</th><th>Variable</th></tr><tr><td colspan="3">Research</td></tr>' +
      '<tr><th rowspan="2">Lab 7</th><td colspan="2">120</td></tr><tr><td>7</td><td>9</td></tr></table>',
  );
  const chunks = tableChunks(a, '');
  assert.match(chunks[1], /Research.*Lab 7.*Cost \/ أعمدة مدمجة 2–3: 120/s);
  assert.doesNotMatch(chunks[1], /Fixed|Variable/);
  assert.match(chunks[2], /Research.*Lab 7.*Cost \/ Variable: 9/s);
  assert.doesNotMatch(chunks[2], /120/);
});

test('survey question numbers are not rewritten as academic years', () => {
  const a = plain([['المشارك', 'س ١', 'س ٢'], ['أ', '3', '4']]);
  assert.match(tableChunks(a, 'استبيان')[0], /س ١: 3/);
});

test('labels do not absorb text-only rows, missing values, repeated headers or leading zeros', () => {
  const a = plain([
    ['Major', 'Count'],
    ['CS', 'N/A'],
    ['Math', '20'],
  ]);
  assert.deepEqual(a.headers, [['Major'], ['Count']]);
  assert.equal(a.rows[0].cells[1].value, 'N/A');
  const b = plain([
    ['اسم', 'العدد', 'العدد'],
    ['س', '001', '0'],
  ]);
  assert.match(tableChunks(b, '')[0], /العدد \[2\]: 001.*العدد \[3\]: 0/);
});

test('a worksheet retains source addresses across blank columns and merged header tiers', () => {
  const a = sheetLayout([
    {
      rowNumber: 5,
      cells: [
        { address: 'A5', text: 'الفرع', mergeMaster: 'A5' },
        { address: 'C5', text: 'الإيرادات' },
        { address: 'D5', text: '', mergeMaster: 'C5' },
      ],
    },
    {
      rowNumber: 6,
      cells: [
        { address: 'A6', text: 'الفرع', mergeMaster: 'A5' },
        { address: 'C6', text: 'نقدي' },
        { address: 'D6', text: 'آجل' },
      ],
    },
    {
      rowNumber: 9,
      cells: [
        { address: 'A9', text: 'إربد' },
        { address: 'C9', text: '0' },
        { address: 'D9', text: '31' },
      ],
    },
  ]);
  assert.deepEqual(a?.headers, [['الفرع'], [], ['الإيرادات', 'نقدي'], ['الإيرادات', 'آجل']]);
  assert.equal(a?.rows[0].row, 9);
  assert.equal(a?.rows[0].cells[2].column, 4);
  assert.equal(
    sheetLayout([{ rowNumber: 2, cells: [{ address: 'A2', text: '', mergeMaster: 'A1' }] }]),
    undefined,
  );
});

test('a detached header must match year runs, and conflicting counts never get combined', () => {
  const rows = [
    ['مج', 'س ٢', 'س ١', 'مج', 'س ٣', 'س ٢', 'س ١', '', ''],
    ['5', '3', '2', '0', '0', '0', '0', 'ذكور', 'التمريض'],
    ['4', '3', '1', '0', '0', '0', '0', 'إناث', ''],
    ['9', '6', '3', '0', '0', '0', '0', 'المجموع', ''],
  ];
  const context = 'الماجستير الدكتوراه';
  const a = plain(rows, context);
  assert.deepEqual(plain(rows, '## ' + context).headers, a.headers);
  assert.deepEqual(a.headers[2], ['الماجستير', 'س ١']);
  assert.deepEqual(a.headers[5], ['الدكتوراه', 'س ٢']);
  assert.equal(a.rows[0].genderColumn, 8);
  assert.equal(a.rows[1].cells.at(-1)?.value, 'التمريض');
  assert.equal(tableChunks(a, '').length, 1);
  assert.deepEqual(plain(rows, 'الماجستير').headers[2], ['س ١']);
  rows[3][1] = '7';
  const b = plain(rows, context);
  assert.equal(b.rows[0].genderColumn, undefined);
  assert.equal(tableChunks(b, '').length, 3);
});

test('wide records keep row context, unsupported nested tables preserve original data', () => {
  const html =
    '<table><tr><th>Course</th>' +
    Array.from({ length: 75 }, (_, i) => '<th>Measure ' + i + '</th>').join('') +
    '</tr><tr><td>Topology</td>' +
    '<td>123</td>'.repeat(75) +
    '</tr></table>';
  const chunks = prepareChunks(input(exported(html)));
  assert.ok(chunks.length > 1 && chunks.every((c) => c.text.includes('Topology') && c.text.length <= 800));
  assert.match(chunks.at(-1)!.text, /Measure 74: 123/);
  const nested = exported('<table><tr><td><table><tr><td>معلومة</td></tr></table></td></tr></table>');
  assert.equal(prepareChunks(input(nested))[0].text, nested);
});

test('CSV rows retain addresses and headers in later chunks', () => {
  const rows = Array.from(
    { length: 60 },
    (_, i) =>
      'CSV table: Costs\nRecord: ' +
      (i + 1) +
      '\nA' +
      (i + 1) +
      ': "' +
      (i ? 'ABC' : 'Name') +
      '"\nB' +
      (i + 1) +
      ': "' +
      (i ? i : 'Cost') +
      '"',
  );
  const chunks = prepareChunks(input(rows.join('\n\n'), 'Costs.csv'));
  assert.ok(chunks.length > 1 && chunks.every((c) => c.text.length <= 800));
  assert.match(chunks.at(-1)!.text, /B=Cost[\s\S]*B60: "59"/);
});

test('wide worksheets carry the relevant column label and retain formula metadata', () => {
  const fields = Array.from({ length: 24 }, (_, i) => String.fromCharCode(65 + i));
  const head = fields.map((c) => c + '1: "Detailed budget indicator ' + c + '"').join('\n');
  const body = fields.map((c) => c + '2: "10"; formula="4+6"').join('\n');
  const chunks = prepareChunks(
    input('Worksheet: Budget\nRow: 1\n' + head + '\n\nWorksheet: Budget\nRow: 2\n' + body, 'budget.xlsx'),
  );
  assert.ok(chunks.every((c) => c.text.length <= 800));
  assert.match(chunks.at(-1)!.text, /X=Detailed budget indicator X\nX2: "10"; formula="4\+6"/);
});

test('large reports repack short rows without crossing sections or dropping values', () => {
  const rows = Array.from({ length: 320 }, (_, i) => '<tr><td>Part</td><td>' + i + '</td></tr>').join('');
  const doc = input(exported('<table><tr><th>Kind</th><th>Index</th></tr>' + rows + '</table>'));
  doc.sections.push({ location: 'page 3', text: 'A different section' });
  const chunks = prepareChunks(doc);
  assert.ok(chunks.length <= 300 && chunks.every((c) => c.text.length <= 800));
  assert.equal(chunks.at(-1)?.text, 'A different section');
  const values = chunks.flatMap((c) => [...c.text.matchAll(/Index: (\d+)/g)].map((m) => Number(m[1])));
  assert.deepEqual(
    values,
    Array.from({ length: 320 }, (_, i) => i),
  );
});

test('document headings scope tables and reset on a sibling or a new page', () => {
  const table = exported('<table><caption>ميزانية</caption><tr><th>البند</th><th>الكلفة</th></tr>' +
    '<tr><td>كتب</td><td>150</td></tr></table>');
  const source = input(['# الجامعة', '## الهندسة', table, '## الطب', table].join('\n\n'));
  source.sections.push({ location: 'page 3', text: table });
  const rows = prepareChunks(source).filter(c => c.text.includes('الكلفة: 150'));
  assert.equal(rows.length, 3);
  assert.match(rows[0].text, /الجامعة \/ الهندسة \/ ميزانية/);
  assert.match(rows[1].text, /الجامعة \/ الطب \/ ميزانية/);
  assert.doesNotMatch(rows[1].text, /الهندسة/);
  assert.doesNotMatch(rows[2].text, /الجامعة|الطب/);
});
