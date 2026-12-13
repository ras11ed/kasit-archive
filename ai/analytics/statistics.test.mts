import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getStatistics, compareYears, type MetricRecord } from './statistics.ts';
import { executeAnalyticsPlan } from './agent.ts';

const record = (id: string, department: string, gender: 'male' | 'female', value: number | null, snapshot = '2026-03-29'): MetricRecord => ({
  id, department, gender, value, snapshot, documentId: 'permitted', approved: true,
  fileName: 'synthetic-test.json', page: 1, table: 'test-table', academicYear: null,
  degree: 'all', metric: 'student_count',
});
const query = { snapshot: '2026-03-29', degree: 'all' };
test('aggregates all matching records and excludes unapproved and unauthorized data', () => {
  const records = [record('1', 'A', 'male', 5), record('2', 'A', 'female', 2), record('3', 'B', 'male', 3), record('4', 'B', 'female', 4)];
  records.push({ ...record('5', 'C', 'male', 900), approved: false });
  records.push({ ...record('6', 'D', 'male', 900), documentId: 'forbidden' });
  assert.deepEqual(getStatistics(records, query, ['permitted']).totals, { male: 8, female: 6, total: 14 });
  assert.equal(getStatistics(records, query, []).status, 'no_data');
  assert.equal(getStatistics(records, { ...query, degree: 'doctorate' }, ['permitted']).departments.length, 0);
});
test('missing values stay unknown and duplicates cannot inflate totals', () => {
  const row = record('1', 'A', 'male', 0);
  assert.equal(getStatistics([row, row], query, ['permitted']).departments[0].total, null);
  assert.throws(() => getStatistics([row, { ...row, id: '2' }], query, ['permitted']));
});
test('compares matching departments, handles missing years and zero baselines', () => {
  const rows = [record('1', 'A', 'male', 0, '2025-03-29'), record('2', 'A', 'female', 0, '2025-03-29'), record('3', 'A', 'male', 5), record('4', 'A', 'female', 2)];
  const result = compareYears(rows, { fromSnapshot: '2025-03-29', toSnapshot: query.snapshot, degree: 'all' }, ['permitted']);
  assert.equal(result.departments[0].difference, 7);
  assert.equal(result.departments[0].percentageChange, null);
  const missing = compareYears(rows, { fromSnapshot: '2024-03-29', toSnapshot: query.snapshot, degree: 'all' }, ['permitted']);
  assert.equal(missing.departments[0].difference, null);
});

test('agent tools preserve scope, citations, and ordinary document routing', () => {
  const rows = [record('1', 'A', 'male', 5), record('2', 'A', 'female', 2)];
  const plan = { name: 'getStatistics' as const, args: query };
  const result = executeAnalyticsPlan(plan, rows, ['permitted'])!;
  assert.equal(result.status, 'answered');
  assert.equal(result.sources.length, 2);
  assert.match(result.answer, /المجموع 7/);
  assert.equal(executeAnalyticsPlan(plan, rows, [])!.status, 'insufficient_evidence');
  assert.throws(() => executeAnalyticsPlan({ ...plan, args: { ...query, documentIds: ['forbidden'] } }, rows, ['permitted']));
  assert.equal(executeAnalyticsPlan({ name: 'searchDocuments', args: {} }, rows, ['permitted']), undefined);
  assert.equal(executeAnalyticsPlan({ name: 'compareYears', args: { fromSnapshot: '2025-03-29', toSnapshot: query.snapshot, degree: 'all' } }, rows, ['permitted'])!.status, 'insufficient_evidence');
});
