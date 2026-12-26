import { embedWithMistral, MISTRAL_EMBEDDING_MODEL } from "./mistral-embeddings.ts";

export type EmbeddingProvider = "e5" | "mistral";
type Purpose = "document" | "query";

const E5_MODEL = "Xenova/multilingual-e5-small";
const E5_DIMENSIONS = 384;

export function embeddingProvider(): EmbeddingProvider {
  const provider = process.env.EMBEDDING_PROVIDER ?? "mistral";
  if (provider === "e5" || provider === "mistral") return provider;
  throw new Error("EMBEDDING_PROVIDER must be e5 or mistral.");
}

export function modelFor(provider: EmbeddingProvider): string {
  return provider === "mistral" ? MISTRAL_EMBEDDING_MODEL : E5_MODEL;
}

export async function embedTexts(
  texts: string[],
  purpose: Purpose,
  provider: EmbeddingProvider = embeddingProvider(),
): Promise<number[][]> {
  if (!texts.length) return [];
  // Validate the entire input before sending any billable batches.
  if (texts.some((text) => !text.trim())) {
    throw new Error("لا يمكن توليد embedding لنص فارغ.");
  }
  if (provider === "mistral") return embedWithMistral(texts);

  const vectors: number[][] = [];
  for (const text of texts) vectors.push(await embedWithE5(text, purpose));
  return vectors;
}

export async function embedText(
  text: string,
  purpose: Purpose,
  provider: EmbeddingProvider = embeddingProvider(),
): Promise<number[]> {
  const [vector] = await embedTexts([text], purpose, provider);
  return vector;
}

// نحمّل النموذج مرة واحدة ونستخدمه لكل المقاطع.
async function loadModel() {
  const { pipeline } = await import("@huggingface/transformers");
  return pipeline("feature-extraction", E5_MODEL, {
    device: "cpu",
    dtype: "q8",
    cache_dir: process.env.FIKR_HOSTED === "1" ? "/tmp/models" : undefined,
  });
}

let modelPromise: ReturnType<typeof loadModel> | undefined;

async function embedWithE5(text: string, purpose: Purpose): Promise<number[]> {
  modelPromise ??= loadModel();
  const model = await modelPromise;

  const prefix = purpose === "document" ? "passage: " : "query: ";
  const input = prefix + text.trim();

  // نفحص الطول حتى لا يُحذف جزء من النص بصمت.
  const tokens = await model.tokenizer(input, {
    truncation: false,
  });

  if (tokens.input_ids.dims[1] > 512) {
    throw new Error("المقطع تجاوز 512 token؛ يحتاج تقسيمًا أصغر.");
  }

  const output = await model(input, {
    pooling: "mean",
    normalize: true,
  });

  const vector = [...output.data].map(Number);

  if (vector.length !== E5_DIMENSIONS || !vector.every(Number.isFinite)) {
    throw new Error("ناتج الـembedding غير صالح.");
  }

  return vector;
}
