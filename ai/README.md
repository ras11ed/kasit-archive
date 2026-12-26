# RAG and analytics handoff

Run these commands from `ai/` with Node.js installed:

```powershell
npm ci
npm ci --prefix processing
npm run typecheck
npm test
```

Configuration comes from the single `.env` at the repository root (see
`.env.example`), which the npm scripts load: `DATABASE_URL`, `MISTRAL_API_KEY`
and `MISTRAL_MODEL=mistral-medium-latest`. The model setting is configurable and
depends on models available to the API key.

The `rag` package indexes approved text through `indexDocument()` and answers
through `runAgent()`. The processing component's `indexExport.input` matches the
indexing contract in `rag/types.ts`. `ocr-adapter.ts` supports older accepted PDF
artifacts. Other file formats should use the processing component's unified export.

Before first database setup, enable pgvector in the intended Neon database:

```sql
CREATE EXTENSION IF NOT EXISTS vector;
```

### Local embeddings and chunking

Indexing and search use only `Xenova/bge-m3` (CPU, ONNX Q8, 1024 dimensions,
normalized CLS pooling and cosine distance). The model downloads on first use.
Keep the model cache writable. Document and query embeddings run locally.
Chat and OCR still use their own Mistral settings. Remove any obsolete
`EMBEDDING_PROVIDER` setting from the worker environment.

Indexing follows the headings and paragraphs in approved content. Long prose
uses cosine similarity between neighbouring sentence groups to find topic
changes. A document can use up to 64 extra local embedding inputs for this.
Remaining long passages split at sentence or word boundaries with an overlap
of 120 characters. The upper limits are 800 characters per chunk and 300
chunks per document.

Tables use a separate path. Rows carry their labels, parent headings, column
paths and source locations. Merged numbers stay single observations. Related
male, female and total rows share a chunk only when their counts agree. Wide
rows split at field boundaries where possible. CSV and Excel retain cell
addresses and available formulas. Unrecognized tables fall back to source text.

### Upgrading an existing archive

Use Node 24 in `ai/`. Verify `DATABASE_URL` on a test database first.
Apply archive migrations so that `archive_scope` exists. Pause old indexing
workers before setup. The new constraint requires BGE-M3 for new writes.

1. Run `npm run setup:rag`. It adds `embedding_bge_m3 vector(1024)` in a
   transaction. It preserves existing vectors and chunk IDs. Older vectors
   cannot serve BGE-M3 queries even when their dimensions match.
2. Preview the missing vectors for an authorized user. Use
   `--document DOCUMENT_UUID` to pilot one published document.

```sh
npm run embeddings:backfill -- --viewer USER_UUID
```

3. Add `--apply` to process that scope locally and write completed documents
   atomically. The command preserves the original index model metadata,
   text and locations. Retry a partial run with the same arguments.
4. Recheck coverage for all intended programs and any restored documents.
   Search rejects incomplete scopes. Start the updated worker once coverage
   is complete and verify a search and its citations.

Backfill uses existing chunk text. To apply new chunk boundaries to an older
document, create a revision from its accepted content and complete review so
the new version gets a fresh index. No OCR rerun is needed for that workflow.

### Chat

The document agent uses up to two generation steps with Mistral Chat Completions.
Each HTTP attempt has a 30-second timeout. Temporary server or transport failures
are retried once. Billing, quota and authentication failures are returned directly.
Set MISTRAL_API_KEY and MISTRAL_MODEL on the server. No Gemini key is required.
Live checks with mistral-small-latest verified search tool calling, a cited answer,
and an insufficient-evidence response. Account billing and service availability
still determine whether live generation can run.
## Analytics integration

`worker.ts` connects this to the chat. When a document is indexed, `analytics/extract-records.ts`
reads student counts from the human-approved tables and `analytics/records-store.ts` saves them
in `analytics_records`. The same table layout parser supplies row-aware search
chunks and separate `table_layout_v1` records for reviewed grids with up to
100,000 positions. These records retain column paths, source positions and
group labels. They are separate from validated numeric metrics. The chat checks
`answerFromEnrollment`, then `answerFromStatistics`, then document search.

`npm run setup:rag` creates `analytics_records`; run it again on databases set up earlier.
Documents indexed before the table existed have no records until they are indexed again.

A table is used only if it names departments, gender (as columns or as rows), a date or
academic year, and students, and its own totals add up. Tables split by major, graduates,
admissions, several dates or unclear degrees are skipped and stay searchable as text.
Equal copies of a report count once; reports that disagree are left to document search.

The frontend supplies the authenticated document scope.
The shared record type is in `analytics/statistics.ts`. Each record represents
one department/gender/degree/snapshot cell, with filename, page and table source.
`degree: "all"` represents a reviewed all-degree total, not an inferred sum of
degree-specific rows. Missing values are `null`. Dates and academic years are
separate fields. Duplicate cells require resolution before aggregation.

The planner selects getStatistics, compareYears, document search or clarification.
Common unambiguous enrollment count questions that match the approved catalog
are routed locally, including Arabic AI abbreviations and English questions.
These questions require no Mistral call. The local router only uses supported
department totals and exact available periods. Other questions use the model
planner. Database access and approved records must still be available.
Arithmetic and source construction are deterministic. The scope is provided by
the server, independently of model arguments. Authentication and authorized
record retrieval remain the backend's responsibility.

Tests use synthetic data, mocked model responses and an in-memory PostgreSQL
database with pgvector. No live credentials are needed. They cover
aggregation, missing values, duplicate cells, comparison, citations and scope.
Only one real enrollment snapshot has been exercised locally. Year-comparison
tests use synthetic records.
The current document tool retrieves six chunks, so exhaustive lists need further
retrieval work. Citation validation checks reference consistency, not factual
entailment of every claim. General table extraction quality requires review.
