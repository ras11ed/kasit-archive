type RequestFunction = (url: string, init: RequestInit) => Promise<Response>;

// A session keeps one model after the first successful response so function-call
// history and thought signatures are never transferred between different models.
export function createGeminiSession(request: RequestFunction = fetch) {
  let selectedModel: string | undefined;
  return async (url: string, init: RequestInit): Promise<Response> => {
    const primary = /\/models\/(gemini-[\w.-]+):generateContent$/.exec(url)?.[1];
    if (!primary) throw new Error('عنوان خدمة Gemini غير صالح.');
    const fallbackSetting = process.env.GEMINI_FALLBACK_MODELS ?? 'gemini-flash-lite-latest,gemini-2.5-flash-lite';
    const models = selectedModel ? [selectedModel] : [...new Set([primary, ...fallbackSetting.split(',').map(value => value.trim()).filter(Boolean)])].slice(0, 3);
    if (models.some(model => !/^gemini-[\w.-]+$/.test(model))) throw new Error('اسم نموذج Gemini البديل غير صالح.');
    const history = typeof init.body === 'string' ? JSON.parse(init.body) : {};
    const hasModelHistory = history.contents?.some((message: { role?: string }) => message.role === 'model');
    // Also guard callers that did not retain the session between turns.
    const candidates = hasModelHistory && !selectedModel ? [primary] : models;
    for (let index = 0; index < candidates.length; index++) {
      const model = candidates[index];
      const timeout = AbortSignal.timeout(15000);
      const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
      let response: Response;
      try {
        response = await request(url.replace(`/models/${primary}:`, `/models/${model}:`), { ...init, signal });
      } catch (error) {
        if (init.signal?.aborted) throw error;
        if (index === candidates.length - 1) throw new Error('Gemini temporarily unavailable: connection or timeout');
        continue;
      }
      if (response.ok) {
        selectedModel = model;
        return response;
      }
      const recoverable = [404, 500, 502, 503, 504].includes(response.status);
      if (!recoverable || index === candidates.length - 1) return response;
      await response.body?.cancel();
    }
    throw new Error('Gemini temporarily unavailable');
  };
}
