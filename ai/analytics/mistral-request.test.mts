import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createMistralSession } from './mistral-request.ts';
const previousKey = process.env.MISTRAL_API_KEY;
const previousModel = process.env.MISTRAL_MODEL;
before(() => { process.env.MISTRAL_API_KEY = 'synthetic-key'; process.env.MISTRAL_MODEL = 'mistral-small-latest'; });
after(() => {
  if (previousKey === undefined) delete process.env.MISTRAL_API_KEY; else process.env.MISTRAL_API_KEY = previousKey;
  if (previousModel === undefined) delete process.env.MISTRAL_MODEL; else process.env.MISTRAL_MODEL = previousModel;
});

test('Mistral adapter preserves tool IDs, filters tools, and normalizes schemas and responses', async () => {
  const session = createMistralSession(async (url, init) => {
    assert.equal(url, 'https://api.mistral.ai/v1/chat/completions');
    const headers = init!.headers as Record<string, string>;
    assert.equal(headers.Authorization, 'Bearer synthetic-key');
    assert.equal(headers['x-goog-api-key'], undefined);
    const body = JSON.parse(init!.body as string);
    assert.equal(body.model, 'mistral-small-latest');
    assert.equal(body.parallel_tool_calls, false);
    assert.deepEqual(body.tools.map((tool: any) => tool.function.name), ['finish_answer']);
    assert.equal(body.tools[0].function.parameters.type, 'object');
    assert.equal(body.messages[0].role, 'system');
    assert.equal(body.messages[2].tool_calls[0].id, 'Abc123456');
    assert.equal(body.messages[3].tool_call_id, 'Abc123456');
    return Response.json({ choices: [{ finish_reason: 'tool_calls', message: { tool_calls: [{ id: 'Def123456', function: { name: 'finish_answer', arguments: '{"status":"insufficient_evidence","answer":"missing","references":[]}' } }] } }], usage: { total_tokens: 20 } });
  });
  const result = await session('unused', { body: JSON.stringify({
    systemInstruction: { parts: [{ text: 'system' }] },
    contents: [
      { role: 'user', parts: [{ text: 'question' }] },
      { role: 'model', parts: [{ functionCall: { id: 'Abc123456', name: 'search_documents', args: { query: 'q' } } }] },
      { role: 'user', parts: [{ functionResponse: { id: 'Abc123456', name: 'search_documents', response: { evidence: [] } } }] },
    ],
    tools: [{ functionDeclarations: [
      { name: 'search_documents', parameters: { type: 'OBJECT' } },
      { name: 'finish_answer', parameters: { type: 'OBJECT' } },
    ] }],
    toolConfig: { functionCallingConfig: { allowedFunctionNames: ['finish_answer'] } },
  }) });
  const data = await result.json();
  assert.equal(data.candidates[0].finishReason, 'STOP');
  assert.equal(data.candidates[0].content.parts[0].functionCall.args.status, 'insufficient_evidence');
  assert.equal(data.usageMetadata.totalTokenCount, 20);
});

test('Mistral adapter does not retry billing failures and rejects malformed tool arguments', async () => {
  let calls = 0;
  const session = createMistralSession(async () => { calls++; return Response.json({}, { status: 402 }); });
  await assert.rejects(session('unused', { body: '{"contents":[]}' }), /Mistral HTTP 402/);
  assert.equal(calls, 1);
  const malformed = createMistralSession(async () => Response.json({ choices: [{ finish_reason: 'tool_calls', message: { tool_calls: [{ id: 'Abc123456', function: { name: 'finish_answer', arguments: 'broken' } }] } }] }));
  await assert.rejects(malformed('unused', { body: '{"contents":[]}' }));
});
