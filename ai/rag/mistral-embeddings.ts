export const MISTRAL_EMBEDDING_MODEL = "mistral-embed";
const DIMENSIONS = 1024;
const BATCH_SIZE = 16;

export async function embedWithMistral(texts: string[]): Promise<number[][]> {
  const key = process.env.MISTRAL_API_KEY?.trim();
  if (!key) throw new Error("MISTRAL_API_KEY is required for Mistral embeddings.");

  // Reuse identical chunks within this call, without retaining document data between calls.
  const unique = [...new Set(texts)];
  const vectors = new Map<string, number[]>();

  for (let offset = 0; offset < unique.length; offset += BATCH_SIZE) {
    const input = unique.slice(offset, offset + BATCH_SIZE);
    // A timed-out request may already have been billed. Do not replay it automatically.
    const response = await fetch("https://api.mistral.ai/v1/embeddings", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: MISTRAL_EMBEDDING_MODEL, input }),
      signal: AbortSignal.timeout(30_000),
      redirect: "error",
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Mistral embeddings HTTP ${response.status}`);
    }

    // JSON parse exceptions can include raw response text. Keep them out of the job log.
    const result = (await response.json().catch(() => null)) as { data?: unknown } | null;
    if (!Array.isArray(result?.data) || result.data.length !== input.length) {
      throw new Error("Unexpected number of Mistral embeddings.");
    }
    for (const item of result.data) {
      // Indexes are relative to this batch. The response may arrive in a different order.
      const index = item?.index;
      if (
        !Number.isInteger(index) ||
        index < 0 ||
        index >= input.length ||
        vectors.has(input[index])
      ) {
        throw new Error("Invalid or duplicate Mistral embedding index.");
      }
      const vector = item.embedding;
      if (
        !Array.isArray(vector) ||
        vector.length !== DIMENSIONS ||
        !vector.every(Number.isFinite) ||
        !vector.some((value) => value !== 0)
      ) {
        throw new Error("Invalid Mistral embedding vector.");
      }
      vectors.set(input[index], vector);
    }
  }
  return texts.map((text) => vectors.get(text)!);
}
