import type { IndexDocumentInput } from "./types";

export interface PreparedChunk {
  documentId: string;
  fileName: string;
  chunkIndex: number;
  location: string;
  text: string;
}

export function prepareChunks(
  input: IndexDocumentInput
): PreparedChunk[] {
  const chunks: PreparedChunk[] = [];

  const chunkSize = 800;
  const overlap = 120;

  for (const section of input.sections) {
    const text = section.text.trim();

    if (!text) continue;

    for (let start = 0; start < text.length; ) {
      const end = Math.min(start + chunkSize, text.length);

      chunks.push({
        documentId: input.documentId,
        fileName: input.fileName,
        chunkIndex: chunks.length,
        location: section.location,
        text: text.slice(start, end),
      });

      if (end === text.length) break;

      start = end - overlap;
    }
  }

  if (chunks.length === 0) {
    throw new Error("الوثيقة لا تحتوي نصًا قابلًا للفهرسة.");
  }

  return chunks;
}