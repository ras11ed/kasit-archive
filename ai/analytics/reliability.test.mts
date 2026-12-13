import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGeminiSession } from './gemini-request.ts';
import { planAnalytics, executeAnalyticsPlan, planAvailableStatistics } from './agent.ts';
import type { MetricRecord } from './statistics.ts';

const url = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-primary:generateContent';
const input = { body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'test' }] }] }) };
const rows: MetricRecord[] = ['male', 'female'].map((gender, index) => ({
  id: String(index), documentId: 'allowed', fileName: 'synthetic', page: 1, table: 'test', approved: true,
  metric: 'student_count', snapshot: '2026-03-29', academicYear: null,
  department: 'الذكاء الاصطناعي', degree: 'all', gender: gender as 'male' | 'female', value: index + 2,
}));

test('approved enrollment questions work without Gemini configuration or network', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('Network must not be called'); };
  try {
    for (const question of ['كم عدد طلبة الكلية بكل قسم؟', 'كم عدد طلاب قسم ال ai؟', 'How many students in the AI department?']) {
      const plan = await planAnalytics(question, rows, ['allowed']);
      assert.equal(plan.name, 'getStatistics');
      assert.match(executeAnalyticsPlan(plan, rows, ['allowed'])!.answer, /المجموع 5/);
    }
    assert.equal((await planAnalytics('قارن عدد طلبة الكلية بين 2025 و2026', rows, ['allowed'])).name, 'clarify');
    assert.equal(planAvailableStatistics('كم عدد طلبة الدكتوراه بالكلية؟', rows, ['allowed']), undefined);
    assert.equal(planAvailableStatistics('كم عدد طلبة الكلية؟', rows, []), undefined);
    assert.equal(planAvailableStatistics('ما نسبة عدد طلبة الكلية؟', rows, ['allowed']), undefined);
  } finally { globalThis.fetch = originalFetch; }
});

test('doctorate routing uses degree-specific records without counting all-degree totals', async () => {
  const doctorateRows = rows.map(row => ({ ...row, id: row.id + '-phd', degree: 'doctorate', value: row.gender === 'male' ? 3 : 4 }));
  const combined = [...rows, ...doctorateRows];
  const plan = await planAnalytics('عدد طلاب الدكتوراه في الكليه', combined, ['allowed']);
  assert.equal(plan.name, 'getStatistics');
  assert.equal(plan.args.degree, 'doctorate');
  const result = executeAnalyticsPlan(plan, combined, ['allowed'])!;
  assert.match(result.answer, /المجموع 7/);
  assert.ok(result.sources.every(source => JSON.parse(source.text).degree === 'doctorate'));
});

test('temporary provider errors switch models and keep the successful model for tool history', async () => {
  const calls: string[] = [];
  const session = createGeminiSession(async address => {
    calls.push(address);
    return new Response('{}', { status: calls.length === 1 ? 503 : 200 });
  });
  assert.equal((await session(url, input)).status, 200);
  assert.equal((await session(url, { body: JSON.stringify({ contents: [{ role: 'model' }] }) })).status, 200);
  assert.equal(calls.length, 3);
  assert.notEqual(calls[0], calls[1]);
  assert.equal(calls[1], calls[2]);
});

test('persistent outage stops after the configured candidates', async () => {
  let calls = 0;
  const session = createGeminiSession(async () => { calls++; return new Response('{}', { status: 503 }); });
  assert.equal((await session(url, input)).status, 503);
  assert.ok(calls <= 3);
});

test('quota and authentication failures are returned without cycling models', async () => {
  for (const status of [400, 401, 403, 429]) {
    let calls = 0;
    const session = createGeminiSession(async () => { calls++; return new Response('{}', { status }); });
    assert.equal((await session(url, input)).status, status);
    assert.equal(calls, 1);
  }
});

test('transport timeouts can recover before tool history starts', async () => {
  let calls = 0;
  const session = createGeminiSession(async () => {
    if (++calls === 1) throw new DOMException('timeout', 'TimeoutError');
    return new Response('{}');
  });
  assert.equal((await session(url, input)).status, 200);
  assert.equal(calls, 2);
});

test('a model failure after a tool call never transfers thought signatures to another model', async () => {
  const calls: string[] = [];
  const session = createGeminiSession(async address => {
    calls.push(address);
    return new Response('{}', { status: calls.length === 1 ? 200 : 503 });
  });
  await session(url, input);
  assert.equal((await session(url, { body: JSON.stringify({ contents: [{ role: 'model' }] }) })).status, 503);
  assert.equal(calls.length, 2);
  assert.equal(calls[0], calls[1]);
});
