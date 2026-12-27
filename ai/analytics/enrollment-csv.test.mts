import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prepareChunks } from '../rag/chunk-document.ts';
import { enrollmentAnswer } from './enrollment-csv.ts';

const question = 'عدد طلاب علم البيانات';
function fixture(id = 'first', total = '15', male = '7') {
  const name = 'تقرير الاختبار.csv';
  const headers = ['التخصص', 'القسم', 'مستوى السجل', 'تاريخ التقرير', 'الجنس', 'المجموع الكلي لجميع الدرجات'];
  const major = ['علم البيانات', 'الذكاء الاصطناعي', 'تخصص', '2026-03-29'];
  const department = ['', 'الذكاء الاصطناعي', 'مجموع القسم', '2026-03-29'];
  const lines = [
    headers,
    [...major, 'ذكور', male],
    [...major, 'إناث', '٨'],
    [...major, 'المجموع', total],
    [...department, 'ذكور', '15'],
    [...department, 'إناث', '25'],
    [...department, 'المجموع', '40'],
  ];
  const text = lines
    .map((values, i) =>
      [
        'CSV table: ' + name,
        'Record: ' + (i + 1),
        ...values.map((v, j) => String.fromCharCode(65 + j) + (i + 1) + ': ' + JSON.stringify(v)),
      ].join('\n'),
    )
    .join('\n\n');
  return prepareChunks({ documentId: id, fileName: name, sections: [{ text, location: 'CSV' }] }).map(
    (c) => ({ id, fileName: name, content: c.text, chunkIndex: c.chunkIndex }),
  );
}

test('counts only the requested major across overlapping chunks with one citation', () => {
  const chunks = fixture();
  assert.ok(chunks.length > 1);
  for (const q of [question, 'كم عدد طلبة تخصص علم البيانات؟', 'كم طالب في علم البيانات']) {
    const result = enrollmentAnswer(q, chunks, ['first']);
    assert.equal(result?.status, 'answered');
    assert.match(result!.answer, /\*\*15\*\*/);
    assert.equal(result!.sources.length, 1);
    assert.equal(result!.sources[0].location, 'CSV · F2، F3، F4');
  }
  assert.match(enrollmentAnswer('عدد طلاب قسم الذكاء الاصطناعي', chunks, ['first'])!.answer, /\*\*40\*\*/);
  assert.equal(enrollmentAnswer('عدد طلاب علم البيانات السنة الثانية', chunks, ['first']), undefined);
});

test('English enrollment questions use exact Arabic labels and retain source cells', () => {
  for (const q of ['How many students are in Data Science?', 'How many students are enrolled in the Data Science program?']) {
    const result = enrollmentAnswer(q, fixture(), ['first']);
    assert.equal(result?.status, 'answered');
    assert.match(result!.answer, /\*\*15\*\*/);
    assert.equal(result!.sources[0].location, 'CSV · F2، F3، F4');
    assert.equal(enrollmentAnswer(q, fixture(), ['other']), undefined);
  }
  const dept = enrollmentAnswer('Student count for the Department of Artificial Intelligence', fixture(), ['first']);
  assert.match(dept!.answer, /\*\*40\*\*/);
  assert.equal(enrollmentAnswer('How many students are in Data Science and AI?', fixture(), ['first']), undefined);
});

test('scope, conflicts, missing cells and duplicates never inflate a result', () => {
  assert.equal(enrollmentAnswer(question, fixture(), ['other']), undefined);
  for (const rows of [
    fixture('first', '16'),
    fixture('first', '15', ''),
    [...fixture(), ...fixture('other', '17', '9')],
  ]) {
    assert.equal(enrollmentAnswer(question, rows, ['first', 'other'])?.status, 'insufficient_evidence');
  }
  const copies = [...fixture(), ...fixture('other')];
  assert.equal(enrollmentAnswer(question, copies, ['first', 'other'])?.status, 'answered');
});

const report = 'اعطيني احصائية لجميع التخصصات وعددهم';
function breakdown(id = 'first', collegeTotal = 20) {
  const lines = [['تاريخ التقرير', 'مستوى السجل', 'القسم', 'التخصص', 'الجنس', 'المجموع الكلي لجميع الدرجات']];
  function group(level: string, major: string, male: number, female: number, total = male + female) {
    ['ذكور', 'إناث', 'المجموع'].forEach((gender, i) => {
      lines.push(['2026-03-29', level, 'قسم أ', major, gender, String([male, female, total][i])]);
    });
  }
  group('تخصص', 'أ', 2, 5);
  group('تخصص', 'ب', 3, 7);
  group('تخصص', 'أ', 1, 2);
  group('مجموع القسم', '', 6, 14);
  group('مجموع الكلية', '', 6, 14, collegeTotal);
  const text = lines
    .map((values, i) =>
      values.map((v, j) => String.fromCharCode(65 + j) + (i + 1) + ': ' + JSON.stringify(v)).join('\n'),
    )
    .join('\n');
  return [{ id, fileName: 'report.csv', content: text, chunkIndex: 0 }];
}

test('all-major reports merge degree rows, check subtotals and cite only authorized sources', () => {
  for (const question of [
    report,
    'كم عدد الطلاب في كل تخصص؟',
    'إحصائية حسب التخصص',
    'اعطيني التخصصات وعددهم',
  ]) {
    const answer = enrollmentAnswer(question, [...breakdown(), ...breakdown('other', 99)], ['first']);
    assert.equal(answer?.status, 'answered');
    assert.match(answer!.answer, /إجمالي الطلبة \*\*20\*\*/);
    assert.match(answer!.answer, /التخصصات \*\*2\*\*/);
    assert.ok(answer!.answer.includes('| أ | 3 | 7 | **10** |'));
    assert.equal(answer!.sources.length, 1);
    assert.equal(answer!.sources[0].location, 'CSV · F4، F10، F7');
  }
  assert.equal(enrollmentAnswer(report, breakdown(), ['other']), undefined);
  assert.equal(enrollmentAnswer('عدد طلاب البكالوريوس في كل تخصص', breakdown(), ['first']), undefined);
});

test('all-major reports reject inconsistent totals and never sum across documents', () => {
  assert.equal(enrollmentAnswer(report, breakdown('first', 99), ['first'])?.status, 'insufficient_evidence');
  const copies = [...breakdown(), ...breakdown('other')];
  assert.equal(enrollmentAnswer(report, copies, ['first', 'other'])?.status, 'answered');
  copies[1].content = copies[1].content.replaceAll('2026-03-29', '2025-03-29');
  assert.equal(enrollmentAnswer(report, copies, ['first', 'other'])?.status, 'insufficient_evidence');
});

test('gender ratios and differences use reconciled totals and retain all source cells', () => {
  const q = 'كم نسبة الذكور للاناث في جميع التخصصات';
  const a = enrollmentAnswer(q, [...breakdown(), ...breakdown('other', 99)], ['first']);
  assert.equal(a?.status,'answered');
  assert.match(a!.answer,/30.00%/); assert.match(a!.answer,/70.00%/); assert.match(a!.answer,/0.43 : 1/);
  assert.match(a!.sources[0].text,/ذكور 3 · إناث 7/);
  assert.equal(enrollmentAnswer(q,breakdown('first',99),['first'])?.status,'insufficient_evidence');
  assert.equal(enrollmentAnswer(q,breakdown(),['other']),undefined);
  const b=enrollmentAnswer('كم الفرق بين الذكور والاناث في تخصص علم البيانات', fixture(), ['first']);
  assert.match(b!.answer,/الإناث أكبر بفارق \*\*1\*\*/);
});
