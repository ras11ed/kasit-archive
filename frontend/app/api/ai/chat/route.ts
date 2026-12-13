import { NextResponse } from "next/server";
import { and, eq, inArray } from "drizzle-orm";

import { requireUser } from "@/lib/auth";
import { findAccessibleDocument, memberProgramIds } from "@/lib/access";
import { aiService, AiServiceError } from "@/lib/ai-service";
import { db } from "@/lib/db";
import { documentPrograms, documents } from "@/lib/db/schema";

interface AgentAnswer {
  status: "answered" | "insufficient_evidence";
  answer: string;
  sources: { reference: number; documentId: string; fileName: string; location: string; text: string }[];
}

// Answers a question from indexed documents the user can access (or one document if given).
export async function POST(request: Request) {
  const { user, error } = await requireUser();
  if (error) return error;

  const body = await request.json().catch(() => null);
  const message = typeof body?.message === "string" ? body.message.trim() : "";
  const documentId = typeof body?.documentId === "string" ? body.documentId : null;
  // Recent exchanges, so follow-up questions can be understood (at most 3, trimmed).
  const history = (Array.isArray(body?.history) ? body.history : [])
    .filter((turn: unknown): turn is { question: string; answer: string } => {
      const t = turn as { question?: unknown; answer?: unknown };
      return typeof t?.question === "string" && typeof t?.answer === "string";
    })
    .slice(-3)
    .map((turn: { question: string; answer: string }) => ({
      question: turn.question.slice(0, 1000),
      answer: turn.answer.slice(0, 2000),
    }));

  if (!message || message.length > 3000) {
    return NextResponse.json({ error: "Message must be 1–3000 characters." }, { status: 400 });
  }

  let documentIds: string[];

  if (documentId) {
    const document = await findAccessibleDocument(user, documentId);
    if (!document) return NextResponse.json({ error: "Document not found." }, { status: 404 });
    documentIds = document.status === "indexed" ? [document.id] : [];
  } else {
    const programIds = await memberProgramIds(user);
    const rows =
      programIds?.length === 0
        ? []
        : await db
            .selectDistinct({ id: documents.id })
            .from(documents)
            .innerJoin(documentPrograms, eq(documentPrograms.documentId, documents.id))
            .where(
              and(
                eq(documents.status, "indexed"),
                programIds ? inArray(documentPrograms.programId, programIds) : undefined
              )
            );
    documentIds = rows.map((row) => row.id);
  }

  try {
    const result = await aiService<AgentAnswer>("/ask", { json: { question: message, documentIds, history } });
    return NextResponse.json({ reply: result.answer, status: result.status, sources: result.sources });
  } catch (err) {
    if (err instanceof AiServiceError) {
      return NextResponse.json({ error: err.message }, { status: err.status === 503 ? 503 : 502 });
    }
    throw err;
  }
}
