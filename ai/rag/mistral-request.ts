type Part = {
  text?: string;
  functionCall?: { id: string; name: string; args: unknown };
  functionResponse?: { id: string; name: string; response: unknown };
};
interface GenerationInput {
  systemInstruction?: { parts: Part[] };
  contents: { role: string; parts: Part[] }[];
  tools?: { functionDeclarations: { name: string; description?: string; parameters: unknown }[] }[];
  toolConfig?: { functionCallingConfig?: { allowedFunctionNames?: string[] } };
  generationConfig?: { maxOutputTokens?: number; responseMimeType?: string };
}

// The RAG internals use a shared content/parts representation. Translate it at
// this boundary to Mistral messages and tool calls, then normalize the result.
export function createMistralSession(request: typeof fetch = fetch) {
  return async (_url: string, init: RequestInit): Promise<Response> => {
    const key = process.env.MISTRAL_API_KEY?.trim();
    const model = process.env.MISTRAL_MODEL?.trim();
    if (!key || !model || !/^[a-zA-Z0-9._:-]+$/.test(model)) throw new Error('إعدادات Mistral ناقصة أو غير صالحة.');
    const input = JSON.parse(String(init.body)) as GenerationInput;
    const messages: Record<string, unknown>[] = [];
    if (input.systemInstruction) messages.push({ role: 'system', content: input.systemInstruction.parts.map(part => part.text ?? '').join('\n') });
    for (const content of input.contents) {
      const calls = content.parts.flatMap(part => part.functionCall ? [part.functionCall] : []);
      const results = content.parts.flatMap(part => part.functionResponse ? [part.functionResponse] : []);
      const text = content.parts.map(part => part.text ?? '').join('');
      if (calls.length) {
        messages.push({ role: 'assistant', content: text || null, tool_calls: calls.map(call => ({
          id: call.id, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.args) },
        })) });
      } else if (text) {
        messages.push({ role: content.role === 'model' ? 'assistant' : 'user', content: text });
      }
      for (const result of results) messages.push({ role: 'tool', tool_call_id: result.id, name: result.name, content: JSON.stringify(result.response) });
    }
    const allowed = input.toolConfig?.functionCallingConfig?.allowedFunctionNames;
    const declarations = input.tools?.flatMap(group => group.functionDeclarations).filter(tool => !allowed || allowed.includes(tool.name));
    const body = {
      model, messages, max_tokens: input.generationConfig?.maxOutputTokens ?? 2048,
      temperature: 0,
      ...(declarations?.length ? {
        tools: declarations.map(tool => ({ type: 'function', function: {
          ...tool, parameters: JSON.parse(JSON.stringify(tool.parameters, (key, value) => key === 'type' && typeof value === 'string' ? value.toLowerCase() : value)),
        } })), tool_choice: 'any', parallel_tool_calls: false,
      } : {}),
      ...(input.generationConfig?.responseMimeType === 'application/json' ? { response_format: { type: 'json_object' } } : {}),
    };
    const send = async () => {
      let response: Response | undefined;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const timeout = AbortSignal.timeout(30000);
          response = await request('https://api.mistral.ai/v1/chat/completions', {
            method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
            body: JSON.stringify(body), signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
          });
        } catch (error) {
          if (init.signal?.aborted || attempt === 1) throw error;
          continue;
        }
        if (![500, 502, 503, 504].includes(response.status) || attempt === 1) break;
        await response.body?.cancel();
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
      if (!response) throw new Error('Mistral connection failed');
      if (!response.ok) throw new Error(`Mistral HTTP ${response.status}`);
      return response.json();
    };

    // Reject malformed calls before parsing. The agent can use direct retrieval instead.
    const wellFormed = (choice: { message?: { tool_calls?: { id?: unknown; function?: { name?: unknown; arguments?: unknown } }[] } } | undefined) => {
      if (!declarations?.length) return true;
      const calls = choice?.message?.tool_calls ?? [];
      if (!Array.isArray(calls) || calls.length !== 1 || typeof calls[0]?.id !== "string" || !declarations.some(tool => tool.name === calls[0].function?.name)) return false;
      try {
        const args = calls[0].function?.arguments;
        const parsed = typeof args === 'string' ? JSON.parse(args) : args;
        return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed);
      } catch {
        return false;
      }
    };

    const data = await send();
    if (data.choices?.[0] && ['stop', 'tool_calls'].includes(data.choices[0].finish_reason) &&
        !wellFormed(data.choices[0])) {
      return Response.json({ candidates: [{ finishReason: 'INVALID_TOOL', content: { role: 'model', parts: [] } }] });
    }
    const choice = data.choices?.[0];
    const parts: Part[] = [];
    if (typeof choice?.message?.content === 'string') parts.push({ text: choice.message.content });
    for (const call of choice?.message?.tool_calls ?? []) {
      if (typeof call.id !== 'string' || typeof call.function?.name !== 'string') throw new Error('استدعاء أداة Mistral غير صالح.');
      parts.push({ functionCall: { id: call.id, name: call.function.name, args: typeof call.function.arguments === 'string' ? JSON.parse(call.function.arguments) : call.function.arguments } });
    }
    return Response.json({
      candidates: [{ finishReason: ['stop', 'tool_calls'].includes(choice?.finish_reason) ? 'STOP' : choice?.finish_reason ?? 'UNKNOWN', content: { role: 'model', parts } }],
      usageMetadata: { promptTokenCount: data.usage?.prompt_tokens, candidatesTokenCount: data.usage?.completion_tokens, totalTokenCount: data.usage?.total_tokens },
    });
  };
}
