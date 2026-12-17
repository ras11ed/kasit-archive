import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { gzip, gunzip } from "node:zlib";
import { promisify } from "node:util";

const compress = promisify(gzip);
const decompress = promisify(gunzip);
const bucket = process.env.R2_BUCKET_NAME;
// Standalone Railway workers use a volume for fast reads and R2 for recovery.
// Keep local runs isolated even when the developer has production credentials.
function backupsEnabled() {
  return process.env.FIKR_HOSTED === "1" || Boolean(process.env.RAILWAY_SERVICE_ID);
}
let client: S3Client;
function storage() {
  const { R2_ACCESS_KEY_ID: accessKeyId, R2_SECRET_ACCESS_KEY: secretAccessKey, R2_ENDPOINT, R2_ACCOUNT_ID } = process.env;
  if (!bucket || !accessKeyId || !secretAccessKey || !(R2_ENDPOINT || R2_ACCOUNT_ID)) {
    throw new Error("Missing result storage settings.");
  }
  return client ??= new S3Client({
    region: "auto",
    endpoint: R2_ENDPOINT || `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId, secretAccessKey },
  });
}

// Only regular files in the review directory are needed for approval and retry.
// Store one atomic snapshot per document. Never unpack nested paths or links.
export async function persist(id: string, folder: string) {
  if (!backupsEnabled()) return;
  const files: [string, string][] = [];
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (entry.isFile()) files.push([entry.name, await readFile(join(folder, entry.name), "base64")]);
  }
  await storage().send(new PutObjectCommand({
    Bucket: bucket, Key: `fikr-results/v1/${id}.json.gz`,
    Body: await compress(JSON.stringify(files)), ContentType: "application/gzip",
  }));
}

export async function restore(id: string, root: string) {
  if (!backupsEnabled()) return null;
  const response = await storage().send(new GetObjectCommand({
    Bucket: bucket, Key: `fikr-results/v1/${id}.json.gz`,
  })).catch(error => {
    if (error.name === "NoSuchKey") return null;
    throw error;
  });
  if (!response?.Body) return null;
  const bytes = await response.Body.transformToByteArray();
  const files = JSON.parse((await decompress(bytes, { maxOutputLength: 150 << 20 })).toString());
  await mkdir(root, { recursive: true });
  const tmp = await mkdtemp(join(root, ".restore-"));
  const folder = join(root, "document-restored");
  try {
    for (const [name, data] of files) {
      if (!/^[a-z0-9][a-z0-9._-]*$/i.test(name)) throw new Error("Invalid result filename.");
      await writeFile(join(tmp, name), Buffer.from(data, "base64"), { flag: "wx" });
    }
    await rename(tmp, folder).catch(error => {
      if (error.code !== "ENOTEMPTY" && error.code !== "EEXIST") throw error;
    });
    return folder;
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

export async function removeStoredResults(id: string, original: string | null) {
  if (!/^[a-f0-9-]{36}$/i.test(id) || (original !== null && !original.startsWith("documents/"))) {
    throw new Error("Unexpected archive key");
  }
  for (const Key of new Set([`fikr-results/v1/${id}.json.gz`, original])) {
    if (Key) await storage().send(new DeleteObjectCommand({Bucket:bucket, Key}));
  }
}
