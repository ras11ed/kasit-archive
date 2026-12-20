import { GetObjectCommand } from "@aws-sdk/client-s3";
import { createHash } from "node:crypto";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import { z } from "zod";
import { r2, R2_BUCKET_NAME } from "@/lib/storage/r2";

const decompress = promisify(gunzip);
const accepted = z.object({
  schemaVersion: z.literal(1),
  status: z.literal("accepted"),
  documentId: z.string(),
  source: z.object({ sha256: z.string() }),
  units: z.array(z.object({
    unitId: z.string().min(1),
    reference: z.object({
      kind: z.string(),
      pageNumber: z.number().optional(),
      sheetName: z.string().optional(),
      partKind: z.string().optional(),
      tableName: z.string().optional(),
    }),
    contentFormat: z.enum(["plain_text", "structured_cells", "markdown", "html"]),
    content: z.string(),
    acceptedContentHash: z.string(),
  })).min(1),
});

// Read only the accepted payload from the worker's v1 snapshot. Never expose
// review files, author details or unapproved units to an archive reader.
export async function approvedSnapshot(id: string, hash: string | null) {
  const { Body, ContentLength } = await r2.send(new GetObjectCommand({
    Bucket: R2_BUCKET_NAME, Key: `fikr-results/v1/${id}.json.gz`,
  }));
  const limit = 150 << 20;
  if (!Body || !ContentLength || ContentLength > limit) return null;
  const data = await decompress(await Body.transformToByteArray(), { maxOutputLength: limit });
  const files = z.array(z.tuple([z.string(), z.string()])).parse(JSON.parse(data.toString()));
  const entry = files.filter(([name]) => /^accepted-[\w.-]+\.json$/.test(name))
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).at(-1);
  if (!entry) return null;
  const doc = accepted.parse(JSON.parse(Buffer.from(entry[1], "base64").toString().replace(/^\uFEFF/, "")));
  if (doc.documentId !== id || (hash && doc.source.sha256 !== hash)) return null;
  if (doc.units.some(u => createHash("sha256").update(u.content).digest("hex") !== u.acceptedContentHash))
    return null;
  return doc.units.map(({ unitId, reference, contentFormat, content }) =>
    ({ unitId, reference, contentFormat, content, editable: false }));
}
