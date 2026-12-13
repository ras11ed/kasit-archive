// Client for the local AI service (ai/server.ts): processing, review and RAG.

export class AiServiceError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export async function aiService<T = unknown>(
  path: string,
  init: { method?: string; body?: BodyInit; json?: unknown; headers?: Record<string, string> } = {}
): Promise<T> {
  const base = process.env.AI_SERVICE_URL;
  const token = process.env.AI_SERVICE_TOKEN;

  if (!base || !token) {
    throw new AiServiceError("AI service is not configured.", 503);
  }

  let response: Response;

  try {
    response = await fetch(new URL(path, base), {
      method: init.method ?? (init.body || init.json !== undefined ? "POST" : "GET"),
      headers: {
        "x-service-token": token,
        ...(init.json !== undefined ? { "content-type": "application/json" } : {}),
        ...init.headers,
      },
      body: init.json !== undefined ? JSON.stringify(init.json) : init.body,
      cache: "no-store",
    });
  } catch {
    throw new AiServiceError("AI service is unavailable.", 503);
  }

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new AiServiceError(data?.error || `AI service error (${response.status})`, response.status);
  }

  return data as T;
}
