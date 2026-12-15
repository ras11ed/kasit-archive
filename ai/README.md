# RAG and analytics handoff

Run these commands from `ai/` with Node.js installed:

```powershell
npm install
npm run typecheck
npm test
```

Copy `ai/.env.example` to `ai/.env` and fill in `DATABASE_URL` and
`MISTRAL_API_KEY`. The tested setting is `MISTRAL_MODEL=mistral-small-latest`.
When using the integrated website, use its repository-root `.env` and startup
scripts, which load the shared environment for the website and AI service.
Keep credentials in server configuration.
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
The document agent uses up to two generation steps with Mistral Chat Completions.
Each HTTP attempt has a 30-second timeout. Temporary server or transport failures
are retried once. Billing, quota and authentication failures are returned directly.
Set MISTRAL_API_KEY and MISTRAL_MODEL on the server. No Gemini key is required.
Live checks with mistral-small-latest verified search tool calling, a cited answer,
and an insufficient-evidence response. Account billing and service availability
still determine whether live generation can run.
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
These questions require no Mistral call. The local router only uses supported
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
