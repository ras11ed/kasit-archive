@"
# KASIT ARCHIVE

KASIT ARCHIVE is an AI-powered academic document archiving and quality intelligence platform designed for managing, indexing, searching, and analyzing academic documents using AI and Retrieval-Augmented Generation (RAG).

## Project Structure

- `frontend/` — Web application and user interface
- `backend/` — Server-side logic and APIs
- `ai/` — Document processing, embeddings, RAG, LLM, and AI Agent components
- `database/` — Database schemas, migrations, and database-related configuration
- `docs/` — Project documentation
- `tests/` — Automated tests
- `docker/` — Docker and development environment configuration

## Technology Stack

### Web Application

- Next.js
- React
- TypeScript

### Backend

- Next.js Server-Side APIs / Route Handlers
- Server-side business logic
- REST APIs

### Authentication & Authorization

- Auth0
- Role-Based Access Control (RBAC)
- User and group permissions

### Database

- Neon PostgreSQL
- Document metadata
- Users and permissions
- Document processing status
- Indexed document data
- Vector embeddings

### Storage

- File Storage Bucket
- Original uploaded documents
- Document files and related assets

### AI

- AI SDK
- AI Agent
- OCR
- Text Extraction
- Document Processing
- Embeddings
- Semantic Search
- Retrieval-Augmented Generation (RAG)
- Large Language Models (LLMs)

### Core Workflow

```text
User Upload
    ↓
Storage Bucket
    ↓
Document Processing
    ↓
Text Extraction / OCR
    ↓
Chunking
    ↓
Embeddings
    ↓
Indexed Document
    ↓
Database
## Run locally

Two processes: the Next.js app (`frontend/`) and the AI service (`ai/server.ts`), which runs
extraction/OCR, review completion, RAG indexing and the assistant.

Configuration is one file: copy `.env.example` to `.env` at the repository root. Every part of
the project (web app, AI service, drizzle-kit, `ai/` scripts) reads it through its npm scripts,
and `frontend/lib/env.ts` validates it on startup. There is one database (`DATABASE_URL`).

```bash
cd frontend && npm install && npx drizzle-kit migrate
cd ../ai && npm install && (cd processing && npm ci)

cd ai && npm run serve        # AI service on 127.0.0.1:4100
cd frontend && npm run dev    # web app on localhost:3000
```

The RAG tables need pgvector and `cd ai && npm run setup:rag` once per database.
Set `ADMIN_EMAILS` to your email, log in, then assign users to programs on `/admin`.

Document flow: upload (R2 + `documents`) → extraction (`processing`) → human review on
`/ocr-review` → approval recorded with the reviewer → indexing (`indexed`) → searchable by Fikr.
Extraction results are stored under `ai/results/<documentId>/`.
