import { NextResponse, connection } from "next/server";
import {z} from "zod";
import { sql, and, eq } from "drizzle-orm";

import { requireUser } from "@/lib/auth";
import { findAccessibleDocument, reviewAccess } from "@/lib/access";
import { aiService, AiServiceError } from "@/lib/ai-service";
import { db } from "@/lib/db";
import { documents } from "@/lib/db/schema";

function failure(error: unknown) {
  if (error instanceof AiServiceError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  throw error;
}

async function allowedToReview(user: Parameters<typeof reviewAccess>[0], id: string) {
  const [row] = await db.select({ allowed: reviewAccess(user) }).from(documents).where(eq(documents.id, id));
  return row?.allowed === true;
}

const forbidden = () => NextResponse.json({ error: "لا تملك صلاحية اعتماد هذا الإصدار." }, { status: 403 });

// Extracted content units awaiting human review.
export async function GET(_request: Request, ctx: RouteContext<"/api/documents/[id]/review">) {
  await connection();

  const { user, error } = await requireUser();
  if (error) return error;

  const { id } = await ctx.params;
  const document = await findAccessibleDocument(user, id);
  if (!document) return NextResponse.json({ error: "Document not found." }, { status: 404 });

  if (!(document.status === "indexed" && document.reviewedBy && document.reviewedAt) && !(await allowedToReview(user, id))) return forbidden();
  try {
    const result=await aiService<{units:unknown[]}>(`/documents/${id}/review`);
    if(document.status!=='pending_review')return NextResponse.json(result);
    const draft=await db.execute(sql`select edits from review_drafts where user_id=${user.id} and document_id=${id}`);
    return NextResponse.json({...result,edits:draft.rows[0]?.edits??{}});
  } catch (err) {
    return failure(err);
  }
}

// Saves the reviewed content, approves it under the current user's name and starts indexing.
export async function POST(request: Request, ctx: RouteContext<"/api/documents/[id]/review">) {
  const { user, error } = await requireUser();
  if (error) return error;

  const { id } = await ctx.params;
  const document = await findAccessibleDocument(user, id);
  if (!document) return NextResponse.json({ error: "Document not found." }, { status: 404 });

  if (!(await allowedToReview(user, id))) return forbidden();
  if (document.status !== "pending_review") {
    return NextResponse.json({ error: "This document is not awaiting review." }, { status: 409 });
  }

  const body = await request.json().catch(() => null);
  const units = body?.units;

  if (
    !Array.isArray(units) ||
    !units.every((u) => typeof u?.unitId === "string" && typeof u?.content === "string")
  ) {
    return NextResponse.json({ error: "units must be [{ unitId, content }]." }, { status: 400 });
  }

  // Claim this draft once so simultaneous reviewers cannot overwrite each other.
  const [claim] = await db.update(documents).set({ status: "indexing" })
    .where(and(eq(documents.id, id), eq(documents.status, "pending_review"), reviewAccess(user)))
    .returning({id:documents.id});
  if (!claim) return NextResponse.json({ error: "Review already in progress." }, { status: 409 });
  try {
    await aiService(`/documents/${id}/review`, {
      json: { reviewerName: user.name, units },
    });
  } catch (err) {
    await db.update(documents).set({status:"pending_review"})
      .where(and(eq(documents.id,id),eq(documents.status,"indexing")));
    return failure(err);
  }

  await db
    .update(documents)
    .set({ reviewedBy: user.id, reviewedAt: new Date() })
    .where(eq(documents.id, id));

  return NextResponse.json({ ok: true }, { status: 202 });
}
export async function PATCH(request:Request,ctx: RouteContext<"/api/documents/[id]/review">){
 const {user,error}=await requireUser();if(error)return error;
 const {id}=await ctx.params;
 const edits=z.record(z.string().min(1).max(256),z.string()).safeParse(await request.json().catch(()=>null));
 if(!z.uuid().safeParse(id).success||!edits.success||JSON.stringify(edits.data).length>2000000)return NextResponse.json({error:'Invalid draft'},{status:400});
 const result=await db.execute(sql`with eligible as (
 select id from documents where id=${id} and status='pending_review' and ${reviewAccess(user)} for update)
 insert into review_drafts(user_id,document_id,edits)
 select ${user.id},id,${JSON.stringify(edits.data)}::jsonb from eligible
 on conflict(user_id,document_id) do update set edits=excluded.edits,updated_at=now() returning document_id`);
 return result.rows.length?NextResponse.json({ok:true}):forbidden();
}
