import { env } from "./env";

export const aiConfigured = Boolean(env.AI_SERVICE_URL && env.AI_SERVICE_TOKEN);
export const aiUnavailable = "خدمة فِكر غير متصلة حاليًا. AI service is not connected.";

export class AiServiceError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export async function aiService<T = unknown>(
  path: string,
  init: { method?: string; body?: BodyInit; json?: unknown; headers?: Record<string, string> } = {}
): Promise<T> {
  if (!env.AI_SERVICE_URL || !env.AI_SERVICE_TOKEN) throw new AiServiceError(aiUnavailable, 503);
  let response: Response;

  try {
    // Local chat testing must not redirect uploads or indexing away from their storage.
    const localChat = path === "/ask" && env.APP_BASE_URL === "http://localhost:3000" &&
      process.env.FIKR_LOCAL_CHAT === "1";
    response = await fetch(new URL(path, localChat ? "http://127.0.0.1:4100" : env.AI_SERVICE_URL), {
      method: init.method ?? (init.body || init.json !== undefined ? "POST" : "GET"),
      headers: {
        "x-service-token": localChat ? (process.env.FIKR_LOCAL_TOKEN || "") : env.AI_SERVICE_TOKEN,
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
