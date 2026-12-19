import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMistralSession } from '../rag/mistral-request.ts';

test('RAG rejects untrusted tool output without retrying identical generations', async t => {
  const key = process.env.MISTRAL_API_KEY;
  const model = process.env.MISTRAL_MODEL;
  process.env.MISTRAL_API_KEY = 'test';
  process.env.MISTRAL_MODEL = 'test';
  t.after(() => {
    if (key === undefined) delete process.env.MISTRAL_API_KEY;
    else process.env.MISTRAL_API_KEY = key;
    if (model === undefined) delete process.env.MISTRAL_MODEL;
    else process.env.MISTRAL_MODEL = model;
  });
  const search = {id:'test', function:{name:'search_documents',arguments:'{"query":"عدد طلاب علم البيانات"}'}};
  for (const calls of [[], [search,search], [{...search,function:{name:'other',arguments:'{}'}}],
    [{...search,function:{...search.function,arguments:'bad json'}}], [search]]) {
    let sent = 0;
    const run = createMistralSession(async () => {
      sent++;
      return Response.json({choices:[{finish_reason:'stop',message:{content:'unverified',tool_calls:calls}}]});
    });
    const result = await run('', {body:JSON.stringify({
      contents:[], tools:[{functionDeclarations:[{name:'search_documents',parameters:{type:'object'}}]}]
    })});
    const [candidate] = (await result.json()).candidates;
    assert.equal(sent,1);
    if (calls.length === 1 && calls[0] === search) {
      assert.equal(candidate.content.parts[1].functionCall.name,'search_documents');
    } else {
      assert.equal(candidate.finishReason,'INVALID_TOOL');
      assert.deepEqual(candidate.content.parts,[]);
    }
  }
});
