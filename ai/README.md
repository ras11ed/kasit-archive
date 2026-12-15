# RAG and analytics handoff

Run these commands from `ai/` with Node.js installed:

```powershell
npm install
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

Then run `npm run setup:rag`. This writes the two RAG tables to the configured
database and verifies VECTOR(384). Existing tables require compatible columns.
Document IDs are UUIDs supplied by the backend. Reindexing an existing ID is
currently rejected. Indexing is limited to 300 chunks per document.

Embeddings use `Xenova/multilingual-e5-small`, 384 dimensions, CPU q8,
normalized mean pooling and query/passage prefixes. Initial model download needs
internet access. Chunking uses 800 characters with 120-character overlap.
Queries use cosine distance. No HNSW index is created by the setup script.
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
in `analytics_records`. `/ask` loads the records of the permitted documents and tries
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

Tests run on synthetic data without database or provider calls. They cover
aggregation, missing values, duplicate cells, comparison, citations and scope.
Only one real enrollment snapshot has been exercised locally. Year-comparison
tests use synthetic records.
The current document tool retrieves six chunks, so exhaustive lists need further
retrieval work. Citation validation checks reference consistency, not factual
entailment of every claim. General table extraction quality requires review.
