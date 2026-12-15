import { pipeline } from "@huggingface/transformers";

export const EMBEDDING_MODEL = "Xenova/multilingual-e5-small";
export const EMBEDDING_DIMENSIONS = 384;

// نحمّل النموذج مرة واحدة ونستخدمه لكل المقاطع.
function loadModel() {
  return pipeline("feature-extraction", EMBEDDING_MODEL, {
    device: "cpu",
    dtype: "q8",
    cache_dir: process.env.FIKR_HOSTED === "1" ? "/tmp/models" : undefined,
  });
}

let modelPromise: ReturnType<typeof loadModel> | undefined;

export async function embedText(
  text: string,
  purpose: "document" | "query"
): Promise<number[]> {
  if (!text.trim()) {
    throw new Error("لا يمكن توليد embedding لنص فارغ.");
  }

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

  if (
    vector.length !== EMBEDDING_DIMENSIONS ||
    !vector.every(Number.isFinite)
  ) {
    throw new Error("ناتج الـembedding غير صالح.");
  }

  return vector;
}
