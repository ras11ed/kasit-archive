import { fileTypeFromBuffer } from "file-type";
import { TextDecoder } from "node:util";

export type DocumentKind = "pdf" | "docx" | "xlsx" | "image" | "csv";

export interface DetectedDocumentType {
  kind: DocumentKind;
  mimeType: string;
  extension: string;
}

const supportedTypes = new Map<string, DocumentKind>([
  ["application/pdf", "pdf"],
  [
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "docx",
  ],
  [
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "xlsx",
  ],
  ["image/png", "image"],
  ["image/jpeg", "image"],
  ["image/webp", "image"],
  ["image/tiff", "image"],
  ["image/bmp", "image"],
  ["image/gif", "image"],
]);

export async function detectDocumentType(
  data: Uint8Array,
  maxFileBytes: number,
  fileName?: string,
): Promise<DetectedDocumentType> {
  if (
    !Number.isSafeInteger(maxFileBytes) ||
    maxFileBytes <= 0
  ) {
    throw new Error("File size limit must be a positive integer.");
  }

  if (
    !(data instanceof Uint8Array) ||
    data.byteLength === 0
  ) {
    throw new Error("Input file must not be empty.");
  }

  if (data.byteLength > maxFileBytes) {
    throw new Error("Input exceeds the configured file size limit.");
  }

  const csvName = typeof fileName === "string" && /\.csv$/i.test(fileName);
  let detected: Awaited<ReturnType<typeof fileTypeFromBuffer>>;

  try {
    detected = await fileTypeFromBuffer(data);
  } catch (error: unknown) {
    if (
      !csvName ||
      !(error instanceof Error) ||
      error.name !== "EndOfStreamError"
    ) {
      throw error;
    }
  }

  if (!detected && csvName) {
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(data);
    } catch {
      throw new Error("CSV must use UTF-8 encoding.");
    }

    if (
      !text.trim() ||
      /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(text)
    ) {
      throw new Error("CSV contains empty or invalid text.");
    }

    return { kind: "csv", mimeType: "text/csv", extension: "csv" };
  }

  if (!detected) {
    throw new Error("Could not identify the file type.");
  }

  const kind = supportedTypes.get(detected.mime);

  if (!kind) {
    throw new Error(`Unsupported file type: ${detected.mime}`);
  }

  return {
    kind,
    mimeType: detected.mime,
    extension: detected.ext,
  };
}