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

### Embedding providers

Set `EMBEDDING_PROVIDER` in the AI worker environment. The selection applies to
both indexing and search. Chat and OCR keep their own model settings.

| Value | Model | Column on rag_chunks | Processing |
| --- | --- | --- | --- |
| `e5` | `Xenova/multilingual-e5-small` | `embedding vector(384)` | Local CPU q8 after initial download. Normalized mean pooling and query/passage prefixes. |
| `mistral` (default) | `mistral-embed` | `embedding_mistral vector(1024)` | Sends approved chunk text and search queries to Mistral using the server's MISTRAL_API_KEY. Charges may apply. |

Both providers use the same 800-character chunks, 120-character overlap,
300-chunk document limit and cosine distance. Each new document gets vectors
for the selected provider. The original model stays in `rag_documents.embedding_model`.
Backfill adds missing vectors in the other column. The worker checks for
missing vectors before searching the selected documents, including documents
restored after a switch. An incomplete scope produces an explicit error.

### Semantic and table-aware chunking

Both providers use paragraph and sentence boundaries for approved prose. Long
paragraphs can use up to 64 extra embedding inputs per document to locate
topic changes with the selected provider (Mistral probe inputs may be billed).
The maximum chunk size remains 800 characters, with 120-character overlap
when splitting long passages. Table rows retain their labels, hierarchical
column headings, and source locations; merged numeric cells are not duplicated.
CSV and Excel retain cell addresses and available formulas. Unsupported tables
fall back to source text. E5's 512-token input guard remains in force.

Backfill fills missing vectors for existing chunks; it does not change their
boundaries. To apply the improved chunking to an existing document, create
a revision from approved content and complete review to build a fresh index.
This requires no rerun of OCR solely for rechunking.

### Switch an existing archive

Use Node 24 in `ai/`. Run the following on a test database first. Apply the
archive migrations so that `archive_scope` exists. Confirm which database
`DATABASE_URL` points to. On an existing E5 archive, set `EMBEDDING_PROVIDER=e5`
explicitly before updating the worker and keep it set until the Mistral preview reports zero missing vectors.

1. Run `npm run setup:rag`. This changes the configured database in a transaction.
   It preserves E5 vectors, adds the Mistral column and requires at least one
   vector per chunk. It can lock the chunks table during validation.
2. Preview with an authorized archive user's UUID. For a pilot, add
   `--document DOCUMENT_UUID`. These commands are for trusted database
   operators. The viewer ID scopes the job to current, published documents
   visible to that user. Authentication is handled separately by the operator environment.

```sh
npm run embeddings:backfill -- --provider mistral --viewer USER_UUID
```

3. After reviewing the scope and confirming that external processing is permitted,
   add `--apply` to the same command. This step sends missing chunks to Mistral
   in batches of up to 16 and writes each completed document atomically. It
   preserves chunk IDs, text, locations, approvals and analytics. It does not
   rerun OCR. On interruption, preview again and resume. A request that timed
   out may have been billed. Avoid running overlapping jobs.
4. Check every intended program's coverage. Pause indexing briefly for a final
   preview, including any new approvals or restorations. Once missing counts
   are zero, set `EMBEDDING_PROVIDER=mistral` and restart the worker. Check an
   Arabic query, an English query, citations and access scope before resuming.

To revert, repeat the preview and apply steps with `--provider e5` while Mistral
remains active. New Mistral-only chunks must fit E5's 512-token limit including
the prefix. If a chunk exceeds it, leave the current provider active and resolve
that document first. Switch back to `EMBEDDING_PROVIDER=e5` only after verifying
coverage. No vector columns need to be deleted.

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
in `analytics_records`. The table layout parser also saves separate reviewed structural records (`table_layout_v1`) containing column paths and source positions. `/ask` loads the records of the permitted documents and tries
`answerFromStatistics` first; everything else, and any analytics failure, goes to `runAgent`.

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
