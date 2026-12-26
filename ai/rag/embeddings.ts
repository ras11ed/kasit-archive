export const EMBEDDING_MODEL = "Xenova/bge-m3";
const DIMENSIONS = 1024;
const TOKEN_LIMIT = 8192;

async function loadModel() {
  const { pipeline } = await import("@huggingface/transformers");
  return pipeline("feature-extraction", EMBEDDING_MODEL, {
    device: "cpu",
    dtype: "q8",
    session_options: { intraOpNumThreads: 2, interOpNumThreads: 1 },
    cache_dir: process.env.FIKR_HOSTED === "1" ? "/tmp/models" : undefined,
  });
}

let modelPromise: ReturnType<typeof loadModel> | undefined;

// Dense BGE-M3 uses the same unprefixed input for passages and queries.
export async function embedText(text: string): Promise<number[]> {
  const input = text.trim();
  if (!input) throw new Error("لا يمكن توليد embedding لنص فارغ.");
  modelPromise ??= loadModel().catch((error) => {
    modelPromise = undefined;
    throw error;
  });
  const model = await modelPromise;
  const tokens = await model.tokenizer(input, { truncation: false });
  if (tokens.input_ids.dims[1] > TOKEN_LIMIT) {
    throw new Error("المقطع تجاوز 8192 token؛ يحتاج تقسيمًا أصغر.");
  }
  const output = await model(input, { pooling: "cls", normalize: true });
  const vector = Array.from(output.data, Number);
  if (vector.length !== DIMENSIONS || !vector.every(Number.isFinite) || !vector.some((x) => x !== 0)) {
    throw new Error("ناتج الـembedding غير صالح.");
  }
  return vector;
}

export async function embedTexts(texts: string[]): Promise<number[][]> {
  if (texts.some((text) => !text.trim())) throw new Error("لا يمكن توليد embedding لنص فارغ.");
  const vectors = new Map<string, number[]>();
  for (const text of new Set(texts)) vectors.set(text, await embedText(text));
  return texts.map(text => vectors.get(text)!);
}
