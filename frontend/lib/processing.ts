import { GetObjectCommand } from "@aws-sdk/client-s3";
import { and, eq, inArray } from "drizzle-orm";

import { aiService } from "./ai-service";
import { db } from "./db";
import { documents } from "./db/schema";
import { r2, R2_BUCKET_NAME } from "./storage/r2";

// Formats ai/processing can extract (detected from content, checked by extension here).
export const SUPPORTED_EXTENSIONS = [
  ".pdf", ".docx", ".xlsx", ".csv",
  ".png", ".jpg", ".jpeg", ".webp", ".tif", ".tiff", ".bmp", ".gif",
];

/** Hands the file to the AI service, which processes it in the background. */
export async function startProcessing(documentId: string, fileName: string, data: Uint8Array,pdfMode?:"native_only"|"missing_text"|"all_pages") {
  try {
    await aiService(`/documents/${documentId}/process`, {
      body: Buffer.from(data),
      headers: {
        "content-type": "application/octet-stream",
        ...(pdfMode&&/\.pdf$/i.test(fileName)?{"x-pdf-ocr-mode":pdfMode}:{}),
        "x-file-name": encodeURIComponent(fileName),
      },
    });
    return true;
  } catch (error) {
    await db
      .update(documents)
      .set({
        status: "failed",
        processingError: error instanceof Error ? error.message : "Processing could not start.",
      })
      .where(and(eq(documents.id, documentId),inArray(documents.status,["uploaded","processing"])));
    return false;
  }
}

export async function readStoredFile(storagePath: string) {
  const object = await r2.send(new GetObjectCommand({ Bucket: R2_BUCKET_NAME, Key: storagePath }));

  if (!object.Body) throw new Error("Stored file is empty.");

  return { object, data: await object.Body.transformToByteArray() };
}
