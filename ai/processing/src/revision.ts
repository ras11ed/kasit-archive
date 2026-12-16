import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { loadAcceptedDocument } from './load-accepted-document.js';
import { parseReviewableDocument, reviewRequestSchema } from './document-schemas.js';

// Fork a verified snapshot. Keep the original OCR baseline, and seed the new
// working files from the prior human corrections, never its approval.
export async function forkReview(source: string, expectedId: string, id: string, root: string) {
  const accepted = await loadAcceptedDocument(source);
  if (accepted.documentId !== expectedId || !accepted.reviewRequestFile) throw Error('Missing approved source');
  const dir = dirname(source);
  const read = async (name: string) => JSON.parse(await readFile(join(dir, name), 'utf8'));
  const base = parseReviewableDocument(await read(accepted.reviewableFile));
  const request = reviewRequestSchema.parse(await read(accepted.reviewRequestFile));
  if (request.status !== 'completed' || !request.items.length) throw Error('No editable units');
  await mkdir(root, { recursive: true });
  const folder = await mkdtemp(join(root, '.revision-'));
  const snapshot = JSON.stringify({ ...base, documentId:id });
  await copyFile(join(dir, base.source.storedFile), join(folder, base.source.storedFile));
  await writeFile(join(folder, 'reviewable-document.json'), snapshot);
  await writeFile(join(folder, 'review-request.json'), JSON.stringify({
    ...request, status:'open', completedAt:undefined, acceptedFile:undefined, documentId:id,
    reviewableSha256:createHash('sha256').update(snapshot).digest('hex'),
  }));
  for (const item of request.items) {
    const prior = accepted.units.find(unit => unit.unitId === item.unitId);
    if (!prior || !/^[a-z0-9][a-z0-9._-]*$/i.test(item.extractedFile)) throw Error('Invalid review file');
    await writeFile(join(folder,item.extractedFile),prior.content,{flag:'wx'});
  }
  const ready = join(root, 'document-revision');
  await rename(folder, ready);
  return ready;
}
