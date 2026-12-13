# RAG and analytics handoff

Run these commands from `ai/` with Node.js installed:

```powershell
npm install
npm run typecheck
npm test
```

Create a local `ai/.env` with `DATABASE_URL`, `GEMINI_API_KEY`, and
`GEMINI_MODEL=gemini-3.1-flash-lite`. Keep credentials in server configuration.
Run scripts from `ai/` so dotenv resolves this file. The model setting is
configurable and depends on models available to the API key.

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
The document agent uses up to two generation steps. Each HTTP attempt has a
15-second timeout. Before the first successful response, it can try up to three
models on temporary server failures, retired models or connection failures.
Set `GEMINI_FALLBACK_MODELS` to a comma-separated list of compatible Gemini models
available to the project's API key. Defaults are `gemini-flash-lite-latest` and
`gemini-2.5-flash-lite`. A fallback model is retained for the rest of a document
agent session. Tool-call signatures are never transferred between models.
Quota and authentication failures are returned without cycling models. If all
models fail, generation remains unavailable and the caller receives an error.

## Analytics integration

The backend supplies approved `MetricRecord[]` and authenticated document scope.
The shared record type is in `analytics/statistics.ts`. Each record represents
one department/gender/degree/snapshot cell, with filename, page and table source.
`degree: "all"` represents a reviewed all-degree total, not an inferred sum of
degree-specific rows. Missing values are `null`. Dates and academic years are
separate fields. Duplicate cells require resolution before aggregation.

```ts
import { planAnalytics, executeAnalyticsPlan } from './analytics/agent.ts';
import { runAgent } from './rag/index.ts';

// Obtain approvedRecords and permittedIds through authenticated backend logic.
const plan = await planAnalytics(question, approvedRecords, permittedIds);
const result = executeAnalyticsPlan(plan, approvedRecords, permittedIds)
  ?? await runAgent({ question, documentIds: permittedIds });
```

The planner selects getStatistics, compareYears, document search or clarification.
Common unambiguous enrollment count questions that match the approved catalog
are routed locally, including Arabic AI abbreviations and English questions.
These questions require no Gemini call. The local router only uses supported
department totals and exact available periods. Other questions use the model
planner. Database access and approved records must still be available.
Arithmetic and source construction are deterministic. The scope is provided by
the server, independently of model arguments. Authentication and authorized
record retrieval remain the backend's responsibility.

Tests run on synthetic data without database or provider calls. They cover
aggregation, missing values, duplicate cells, comparison, citations and scope.
Only one real enrollment snapshot has been exercised locally. Year-comparison
tests use synthetic records. The backend Analytics API integration remains pending.
The current document tool retrieves three chunks, so exhaustive lists need further
retrieval work. Citation validation checks reference consistency, not factual
entailment of every claim. General table extraction quality requires review.
