// AI service used by the Next.js app (frontend/lib/ai-service.ts).
// Runs extraction (processing/), human-review completion and RAG indexing/answers (rag/).
// Bind locally by default. Hosted containers explicitly opt into external traffic.
//
// Document status lifecycle (documents.status):
//   uploaded → processing → pending_review → indexing → indexed, or failed at any step.

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createHmac, timingSafeEqual } from "node:crypto";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { neon } from "@neondatabase/serverless";

import { visualReview } from "./processing/src/visual-review.ts";
import { contentHash } from "./processing/src/reviewable-document.ts";
import { validateReviewedTables } from "./processing/src/validate-reviewed-tables.ts";
import { processAndSaveFile } from "./processing/src/process-and-save.ts";
import { forkReview } from "./processing/src/revision.ts";
import { completeStoredReview } from "./processing/src/accept-document-cli.ts";
import { exportIndexDocument } from "./processing/src/export-index-document-cli.ts";
import { parseReviewableDocument, reviewRequestSchema } from "./processing/src/document-schemas.ts";
import { fileProcessingOptionsFromEnvironment, type PdfOcrMode } from "./processing/src/process-file-cli.ts";
import { indexDocument, runAgent } from "./rag/index.ts";
import { embeddingProvider } from "./rag/embeddings.ts";
import { fillDocumentVectors } from "./rag/embedding-store.ts";
import type { IndexDocumentInput } from "./rag/types.ts";
import { answerFromStatistics } from "./analytics/agent.ts";
import { answerFromEnrollment } from "./analytics/enrollment-csv.ts";
import { answerStructuredCount, answerStructuredGender, isStructuredCountQuestion } from "./analytics/structured-counts.ts";
import { parseGenderCalculation } from "./analytics/gender-calculations.ts";
import { loadRecords, loadStructuredTables, readAnalytics, saveRecords } from "./analytics/records-store.ts";
import { env } from "./env.ts";
import { persist, restore, removeStoredResults } from "./results-store.ts";

// Local scripts read the root .env. Containers receive only worker settings.
const TOKEN = env.AI_SERVICE_TOKEN;
const sql = neon(env.DATABASE_URL);
const RESULTS_DIR = resolve(env.AI_RESULTS_DIR ?? resolve(import.meta.dirname, "results"));
const PORT = Number(process.env.PORT || new URL(env.AI_SERVICE_URL).port || 4100);
const HOST = process.env.AI_BIND_HOST || "127.0.0.1";
const OCR_MODE: PdfOcrMode = env.PROCESSING_PDF_OCR_MODE ?? "missing_text";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

// ---------------------------------------------------------------------------
// Jobs: one at a time, since OCR and embeddings are CPU/API heavy.

const active = new Set<string>();
let queue = Promise.resolve();
let keepAlive: ((job: Promise<void>) => void) | undefined;
export function trackJobs(track: (job: Promise<void>) => void) {
  keepAlive = track;
}

// One standalone worker per volume. Record only IDs, never the original files.
const journal = resolve(RESULTS_DIR, ".pending");
const standalone = process.env.FIKR_HOSTED !== "1";
async function enqueue(documentId: string, job: () => Promise<void>) {
  if (active.has(documentId)) throw new HttpError(409, "This document is already being processed.");
  active.add(documentId);

  try {
    if (standalone) await writeFile(resolve(journal, documentId), "", { flag: "wx" });
  } catch (error) {
    active.delete(documentId);
    throw error;
  }
  queue = queue
    .then(job)
    .catch(async (error: unknown) => {
      const message = error instanceof Error ? error.message : "Processing failed.";
      console.error(`[${documentId}]`, error);
      await setStatus(documentId, "failed", message.slice(0, 1000));
    })
    .then(async () => {
      if (standalone) await rm(resolve(journal, documentId), { force: true });
    })
    // Preserve a marker when status storage is down and let subsequent jobs run.
    .catch(() => console.error("Could not finalize job", documentId))
    .finally(() => active.delete(documentId));
  keepAlive?.(queue);
}

async function setStatus(documentId: string, status: string, error: string | null = null) {
  await sql`
    UPDATE documents
    SET status = ${status}::document_status, processing_error = ${error}
    WHERE id = ${documentId}::uuid
  `;
}

async function indexAccepted(documentId: string, input: IndexDocumentInput) {
  if (documentId !== input.documentId) throw new Error("Index document ID mismatch.");
  await setStatus(documentId, "indexing");

  const [existing] = await sql`SELECT 1 FROM rag_documents WHERE id = ${documentId}::uuid`;
  if (existing) {
    await fillDocumentVectors(sql, documentId, embeddingProvider(), { indexingJob: true });
  } else {
    await indexDocument(input);
  }
  await indexStatistics(documentId);

  await setStatus(documentId, "indexed");
}

// Student counts in the approved tables, for exact statistics answers. The document stays
// searchable without them, so a failure here is logged and does not fail the document.
async function indexStatistics(documentId: string) {
  try {
    const folder = await resultFolder(documentId);
    const accepted = folder && (await acceptedFile(folder));
    if (!accepted) throw new Error("No accepted result for this document.");
    const { records, enrollment, structured } = await readAnalytics(accepted);
    await saveRecords(sql, documentId, [...records, ...enrollment, ...structured]);
    console.log(`[${documentId}] ${records.length} statistics records, ${enrollment.length} enrollment tables`);
  } catch (error) {
    console.error(`[${documentId}] statistics were not saved`, error);
  }
}

// ---------------------------------------------------------------------------
// Stored results: RESULTS_DIR/<documentId>/document-<uuid>/

async function resultFolder(documentId: string) {
  const root = resolve(RESULTS_DIR, documentId);
  const entries = await readdir(root).catch(() => []);
  const folder = entries.find((name) => name.startsWith("document-"));
  return folder ? resolve(root, folder) : restore(documentId, root);
}

async function acceptedFile(folder: string) {
  const entries = await readdir(folder);
  const accepted = entries.filter((name) => /^accepted-.+\.json$/.test(name)).sort();
  return accepted.length ? resolve(folder, accepted[accepted.length - 1]) : null;
}

/** Older local approved files may predate saved table-layout records.
 * Read only relevant published IDs selected by the worker, without writing
 * analytics to the shared database or restoring unrelated files from R2.
 */
async function structuredTablesForQuestion(documentIds: string[]) {
  const tables = await loadStructuredTables(sql, documentIds);
  if (process.env.FIKR_HOSTED === "1") return tables;
  const missing = documentIds.filter(id => !tables.some(t => t.documentId === id));
  if (!missing.length) return tables;
  const docs = await sql`
    SELECT id, file_name FROM rag_documents WHERE status='indexed' AND id=ANY(${missing}::uuid[])
  `;
  for (const doc of docs) {
    const name=String(doc.file_name);
    if(!/طالب|طلبة|طلاب|student|enrol/i.test(name)||!/عدد|أعداد|اعداد|إحصا|احصا|statistics|count|enrol/i.test(name)) continue;
    const id=String(doc.id);
    try {
      const root=resolve(RESULTS_DIR,id);
      const folders=(await readdir(root)).filter(n=>n.startsWith("document-"));
      if(folders.length!==1)continue;
      const folder=resolve(root,folders[0]);
      const accepted=(await readdir(folder)).filter(n=>/^accepted-.+\.json$/.test(n));
      if(accepted.length!==1)continue;
      const a=await readAnalytics(resolve(folder,accepted[0]));
      tables.push(...a.structured.filter(t=>t.documentId===id&&t.fileName===name));
    } catch { /* Missing or invalid older local artifact: do not guess. */ }
  }
  return tables;
}
async function readJson(path: string) {
  return JSON.parse((await readFile(path, "utf8")).replace(/^﻿/, ""));
}

async function loadReview(documentId: string) {
  const folder = await resultFolder(documentId);
  if (!folder) throw new HttpError(404, "No extraction result for this document.");

  const document = parseReviewableDocument(await readJson(resolve(folder, "reviewable-document.json")));
  const request =
    document.reviewStatus === "pending_review"
      ? reviewRequestSchema.parse(await readJson(resolve(folder, "review-request.json")))
      : null;

  return { folder, document, request };
}

// ---------------------------------------------------------------------------
// Handlers

async function processDocument(documentId: string, fileName: string, data: Uint8Array, mode:PdfOcrMode) {
  await enqueue(documentId, async () => {
    await setStatus(documentId, "processing");

    // A previous attempt that was already approved only needs indexing again.
    const previous = await resultFolder(documentId);
    const accepted = previous && (await acceptedFile(previous));
    if (accepted) {
      const { input } = await exportIndexDocument(accepted);
      return indexAccepted(documentId, input);
    }

    const root = resolve(RESULTS_DIR, documentId);
    await rm(root, { recursive: true, force: true });

    const result = await processAndSaveFile(
      { documentId, fileName, data },
      fileProcessingOptionsFromEnvironment(mode),
      root
    );

    await persist(documentId, result.saved.outputDirectory);
    if (result.indexExport) {
      await indexAccepted(documentId, result.indexExport.input);
    } else {
      await setStatus(documentId, "pending_review");
    }
  });
}

// Content units: the working copy while a review is open, the approved text once accepted.
async function getReview(documentId: string) {
  const { folder, document, request } = await loadReview(documentId);

  const acceptedPath = request?.status === "open" ? null : await acceptedFile(folder);
  const accepted: Map<string, string> = acceptedPath
    ? new Map(
        ((await readJson(acceptedPath)).units as { unitId: string; content: string }[]).map((u) => [u.unitId, u.content])
      )
    : new Map();

  const units = await Promise.all(
    document.units.map(async (unit) => {
      const editable = request?.status === "open" && unit.reviewStatus === "pending_review" && unit.reviewFile;
      const content=editable?await readFile(resolve(folder,unit.reviewFile!),"utf8"):(accepted.get(unit.unitId)??unit.content);
      return {
        unitId: unit.unitId,
        reference: unit.reference,
        contentFormat: unit.contentFormat,
        score: unit.score,
        reasons: unit.reasons,
        editable: Boolean(editable),
        content, draftHash:contentHash(content),sourceContentHash:unit.sourceContentHash,
      };
    })
  );

  return {
    fileKind: document.fileKind,
    reviewStatus: request?.status ?? "not_required",
    score: document.score,
    units,
  };
}

async function submitReview(documentId: string, body: unknown) {
  const input = body as { reviewerName?: unknown; units?: unknown };
  const reviewerName = typeof input?.reviewerName === "string" ? input.reviewerName.trim() : "";
  const units = Array.isArray(input?.units) ? (input.units as { unitId: string; content: string; baseHash:string }[]) : null;

  if (!reviewerName || !units) throw new HttpError(400, "reviewerName and units are required.");
  if (active.has(documentId)) throw new HttpError(409, "This document is already being processed.");

  const { folder, document, request } = await loadReview(documentId);
  if (request?.status !== "open") throw new HttpError(409, "This document has no open review.");

  const pending=document.units.filter(u=>u.reviewStatus==="pending_review"&&u.reviewFile);
  if(pending.length!==units.length||new Set(units.map(u=>u.unitId)).size!==units.length)throw new HttpError(400,"Review every pending unit exactly once.");
  const writes=[];
  for (const { unitId, content, baseHash } of units) {
    const unit = document.units.find((u) => u.unitId === unitId);
    if (!unit || unit.reviewStatus !== "pending_review" || !unit.reviewFile) {
      throw new HttpError(400, `Unit ${unitId} is not under review.`);
    }
    const path=resolve(folder,unit.reviewFile);
    const previous=await readFile(path,"utf8");
    if(contentHash(previous)!==baseHash)throw new HttpError(409,"Draft changed. Reload before approving.");
    try{validateReviewedTables(unit,content)}catch(e){throw new HttpError(422,e instanceof Error?e.message:"Invalid table")}
    writes.push({path,previous,content});
  }

  let completed;
  try {
    for(const w of writes)await writeFile(w.path,w.content,"utf8");
    completed = await completeStoredReview(folder, { reviewerName });
  } catch (error) {
    for(const w of writes)await writeFile(w.path,w.previous,"utf8");
    // Validation of the corrected content (e.g. malformed table cells) — the reviewer can fix and resubmit.
    throw new HttpError(422, error instanceof Error ? error.message : "Review could not be accepted.");
  }

  await persist(documentId, folder);
  await enqueue(documentId, () => indexAccepted(documentId, completed.indexExport.input));
}

const QUESTION_LIMIT = 3000; // rag/agent.ts rejects longer questions

// The agent answers one question at a time. For follow-ups ("does he…"), recent exchanges are
// prepended as clearly labelled context, newest kept first, within the agent's length limit.
function withConversation(question: string, history: { question: string; answer: string }[]) {
  const suffix = `السؤال الحالي: ${question}`;
  const header = "سياق من المحادثة السابقة لفهم المقصود بالسؤال فقط (ليس دليلاً، ابحث في الوثائق):\n";
  const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);
  const turns: string[] = [];
  let size = header.length + suffix.length + 2;

  for (const turn of [...history].reverse()) {
    const entry = `س: ${clip(turn.question, 300)}\nج: ${clip(turn.answer, 500)}\n`;
    if (size + entry.length > QUESTION_LIMIT) break;
    turns.unshift(entry);
    size += entry.length;
  }

  return turns.length ? `${header}${turns.join("")}\n${suffix}` : question;
}

async function ask(body: unknown) {
  const input = body as { question?: unknown; documentIds?: unknown; history?: unknown; viewerId?:unknown };

  if (
    typeof input?.question !== "string" ||
    !Array.isArray(input.documentIds) ||
    !input.documentIds.every((id) => typeof id === "string" && UUID.test(id))
  ) {
    throw new HttpError(400, "question and documentIds are required.");
  }

  const history = (Array.isArray(input.history) ? input.history : []).filter(
    (turn): turn is { question: string; answer: string } =>
      typeof turn?.question === "string" && typeof turn?.answer === "string"
  );

  if (typeof input.viewerId !== "string" || !UUID.test(input.viewerId)) throw new HttpError(403,"Viewer required.");
  const permitted = await sql`select distinct document_id from archive_scope(${input.viewerId}::uuid)
    where published and document_id=any(${input.documentIds as string[]}::uuid[])`;
  const documentIds = permitted.map(row=>String(row.document_id));
  if (!documentIds.length || documentIds.length !== new Set(input.documentIds).size) {
    throw new HttpError(409,"The available archive has changed.");
  }
  const conversation = withConversation(input.question, history);

  const calculation = parseGenderCalculation(input.question);
  try {
    if (calculation) {
      const enrollment = await answerFromEnrollment(sql, input.question, documentIds);
      if (enrollment) return enrollment;
      const structured = answerStructuredGender(input.question, await structuredTablesForQuestion(documentIds), documentIds);
      if (structured) return structured;
      return {status:'insufficient_evidence', answer:'لا تتوفر قيم معتمدة ومتكاملة للذكور والإناث ضمن النطاق والفترة المطلوبة لإجراء الحساب.', sources:[], steps:['genderCalculation']};
    }
    if (isStructuredCountQuestion(input.question)) {
      const structured = answerStructuredCount(input.question, await structuredTablesForQuestion(documentIds), documentIds);
      if(structured) return structured;
    }
    const enrollment = await answerFromEnrollment(sql, input.question, documentIds);
    if (enrollment) return enrollment;

    const statistics = await answerFromStatistics(
      input.question, await loadRecords(sql, documentIds), documentIds, conversation
    );
    if (statistics) return statistics;
  } catch {
    console.error("Statistics are unavailable; searching documents instead.");
    if (calculation) return {status:'insufficient_evidence', answer:'تعذّر التحقق من القيم المعتمدة لإجراء الحساب. حاول مرة أخرى.', sources:[], steps:['genderCalculation']};
  }

  try {
    return await runAgent({ question: conversation, currentQuestion: input.question, documentIds });
  } catch (error) {
    throw new HttpError(502, error instanceof Error ? error.message : "The assistant failed to answer.");
  }
}

// ---------------------------------------------------------------------------
// HTTP

async function readBody(request: IncomingMessage, limit: number) {
  const chunks: Buffer[] = [];
  let size = 0;

  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, "Request body is too large.");
    chunks.push(chunk);
  }

  return Buffer.concat(chunks);
}

function authorized(request: IncomingMessage) {
  const given = Buffer.from(String(request.headers["x-service-token"] ?? ""));
  const expected = Buffer.from(TOKEN);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

function send(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

// Only process committed database jobs. The HTTP caller cannot supply paths or IDs.
let cleaning = false;
async function drainArchiveCleanup() {
  if (cleaning) return true;
  cleaning = true;
  try {
    const jobs = await sql`select document_id,storage_key from archive_cleanup order by queued_at limit 50`;
    let pending = jobs.length === 50;
    for (const job of jobs) {
      const id = String(job.document_id);
      if (!UUID.test(id) || active.has(id)) { pending = true; continue; }
      try {
        await removeStoredResults(id, job.storage_key as string | null);
        await rm(resolve(RESULTS_DIR,id), {recursive:true,force:true});
        await sql`delete from archive_cleanup where document_id=${id}::uuid`;
      } catch {
        pending = true;
        console.error("Archive cleanup deferred", id);
      }
    }
    return pending;
  } finally {
    cleaning = false;
  }
}
if (standalone && process.env.RAILWAY_SERVICE_ID) {
  const retryCleanup = () => drainArchiveCleanup().catch(() => console.error("Archive cleanup unavailable"));
  setInterval(retryCleanup, 15 * 60_000).unref();
  void retryCleanup();
}

async function route(request: IncomingMessage, response: ServerResponse) {
  const { pathname } = new URL(request.url ?? "/", "http://localhost");
  const method = request.method ?? "GET";

  if (pathname === "/health") return send(response, 200, { ok: true, queue: active.size });
  if (!authorized(request)) throw new HttpError(401, "Invalid service token.");

  if (pathname === "/archive/cleanup" && method === "POST") {
    return send(response, 200, {pending:await drainArchiveCleanup()});
  }

  if (pathname === "/ask" && method === "POST") {
    return send(response, 200, await ask(JSON.parse((await readBody(request, 1 << 20)).toString())));
  }

  const match = pathname.match(/^\/documents\/([^/]+)\/(process|review|revision|tables)$/);
  if (!match || !UUID.test(match[1])) throw new HttpError(404, "Not found.");
  const [, documentId, action] = match;

  if (action === "revision" && method === "POST") {
    const [parent] = await sql`
      select old.id from documents d join documents old on old.archive_id=d.archive_id
      and old.revision=d.revision-1 and old.storage_path=d.storage_path
      where d.id=${documentId}::uuid and d.status='uploaded' and old.status='indexed'
        and old.reviewed_at is not null and old.reviewed_by is not null`;
    if (!parent) throw new HttpError(409, "No approved parent version.");
    const previous = await resultFolder(parent.id);
    const accepted = previous && await acceptedFile(previous);
    if (!accepted) throw new HttpError(409, "The previous extraction is unavailable.");
    const folder = await forkReview(accepted, parent.id, documentId, resolve(RESULTS_DIR, documentId));
    await persist(documentId, folder);
    await setStatus(documentId, "pending_review");
    return send(response, 201, { ok: true });
  }

  if (action === "process" && method === "POST") {
    const fileName = decodeURIComponent(String(request.headers["x-file-name"] ?? ""));
    if (!fileName) throw new HttpError(400, "x-file-name header is required.");
    const mode=/\.pdf$/i.test(fileName)?request.headers["x-pdf-ocr-mode"]??OCR_MODE:OCR_MODE;
    if(mode!=="native_only"&&mode!=="missing_text"&&mode!=="all_pages")throw new HttpError(400,"Invalid PDF mode");
    const maxBytes = fileProcessingOptionsFromEnvironment(mode).limits.maxFileBytes;
    const data = await readBody(request, maxBytes);
    await processDocument(documentId, fileName, new Uint8Array(data),mode);
    return send(response, 202, { ok: true });
  }

  if(action==="tables"&&method==="POST"){
    const input=JSON.parse((await readBody(request,12<<20)).toString());
    const {folder,document,request:review}=await loadReview(documentId);
    const unit=document.units.find(u=>u.unitId===input.unitId);
    if(review?.status!=="open"||!unit?.reviewFile||unit.reviewStatus!=="pending_review")throw new HttpError(409,"Unit not open for review.");
    const base=await readFile(resolve(folder,unit.reviewFile),"utf8");
    if(contentHash(base)!==input.baseHash)throw new HttpError(409,"Review changed. Reload.");
    try{
      const draft=input.draft??base;
      // Bind undo snapshots to this reviewer, document, unit and extraction.
      const sign=(hash:string)=>createHmac("sha256",TOKEN).update(JSON.stringify([documentId,input.reviewerId,unit.unitId,input.baseHash,hash])).digest("hex");
      if(input.action?.kind==="history" && (typeof input.action.content!=="string" ||
        input.action.signature!==sign(contentHash(input.action.content))))throw Error("Invalid undo snapshot.");
      const view=visualReview(unit,draft,input.expectedDraftHash??contentHash(draft),input.action);
      return send(response,200,{...view,signature:sign(view.draftHash)});
    }catch(e){
      const message=e instanceof Error?e.message:"Invalid operation";
      throw new HttpError(message.startsWith("Draft changed")?409:422,message.startsWith("[")?"Unsupported table operation.":message);
    }
  }

  if (action === "review" && method === "GET") return send(response, 200, await getReview(documentId));

  if (action === "review" && method === "POST") {
    await submitReview(documentId, JSON.parse((await readBody(request, 50 << 20)).toString()));
    return send(response, 202, { ok: true });
  }

  throw new HttpError(405, "Method not allowed.");
}

// Recover only jobs owned by this volume. Never invalidate another worker's uploads.
if (standalone) {
  await mkdir(journal, { recursive: true });
  for (const id of await readdir(journal)) {
    if (!UUID.test(id)) continue;
    await sql`
      UPDATE documents
      SET status = 'failed', processing_error = 'Interrupted by an AI service restart. Retry processing.'
      WHERE id = ${id}::uuid AND status IN ('uploaded','processing','indexing')
    `;
    await rm(resolve(journal, id), { force: true });
  }
}

export const server = createServer((request, response) => {
  route(request, response).catch((error: unknown) => {
    const status = error instanceof HttpError ? error.status : error instanceof SyntaxError ? 400 : 500;
    if (status === 500) console.error(error);
    send(response, status, { error: error instanceof Error ? error.message : "Internal error." });
  });
});
if (process.env.FIKR_HOSTED !== "1") server.listen(PORT, HOST, () => {
  console.log(`AI service on http://${HOST}:${PORT} (PDF OCR mode: ${OCR_MODE}, results: ${RESULTS_DIR})`);
});
