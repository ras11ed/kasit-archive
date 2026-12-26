import { proseChunks, semanticProseChunks } from "./prose.ts";
import { sectionParts } from "./table-chunks.ts";
import type { IndexDocumentInput } from "./types";

export interface PreparedChunk {
  documentId: string;
  fileName: string;
  chunkIndex: number;
  location: string;
  text: string;
}

function parts(input: IndexDocumentInput) {
  return input.sections.flatMap((section) =>
    sectionParts(section.text, input.fileName).map((part) => ({ ...part, location: section.location })),
  );
}

function assemble(input: IndexDocumentInput, blocks: { location: string; chunks: string[] }[]) {
  const chunks: PreparedChunk[] = [];
  // For long reports, pack adjacent short rows/paragraphs in their own block
  // before applying the existing document limit. Never truncate a document.
  const compact = blocks.reduce((n, b) => n + b.chunks.length, 0) > 300;
  for (const block of blocks) {
    let previous: PreparedChunk | undefined;
    for (const text of block.chunks) {
      if (!text.trim()) continue;
      if (compact && previous && previous.text.length + 2 + text.length <= 800) {
        previous.text += "\n\n" + text;
        continue;
      }
      previous = {
        documentId: input.documentId,
        fileName: input.fileName,
        chunkIndex: chunks.length,
        location: block.location,
        text,
      };
      chunks.push(previous);
    }
  }
  if (!chunks.length) throw new Error("الوثيقة لا تحتوي نصًا قابلًا للفهرسة.");
  return chunks;
}

export function prepareChunks(input: IndexDocumentInput): PreparedChunk[] {
  return assemble(
    input,
    parts(input).map((part) => ({
      location: part.location,
      chunks: "chunks" in part ? part.chunks : proseChunks(part.prose),
    })),
  );
}

export async function prepareSemanticChunks(
  input: IndexDocumentInput,
  embed: (probes: string[]) => Promise<number[][]>,
): Promise<PreparedChunk[]> {
  const blocks = [];
  // Bound CPU work across all pages of a single document.
  let remaining = 64;
  const probe = (texts: string[]) => {
    remaining -= texts.length;
    return embed(texts);
  };
  for (const part of parts(input)) {
    const chunks = "chunks" in part
      ? part.chunks
      : remaining >= 2
        ? await semanticProseChunks(part.prose, probe, remaining)
        : proseChunks(part.prose);
    blocks.push({ location: part.location, chunks });
  }
  return assemble(input, blocks);
}
