import {sql} from 'drizzle-orm';
import {db} from '@/lib/db';
import {workspace} from '@/lib/workspace-db';
import {readiness} from '@/lib/workspace';
import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth";
import { publishedIds } from "@/lib/access";
import { aiService, AiServiceError } from "@/lib/ai-service";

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
  if (!message || message.length > 3000 || (body?.documentId != null && !documentId)) {
    return NextResponse.json({ error: "Invalid question or scope." }, { status: 400 });
  }
  const usage=await db.execute(sql`insert into assistant_usage as a(user_id,window_start,requests)
   values(${user.id},date_trunc('minute',now()),1)
   on conflict(user_id) do update set window_start=excluded.window_start,
   requests=case when a.window_start=excluded.window_start then a.requests+1 else 1 end
   where a.window_start<>excluded.window_start or a.requests<15 returning requests`);
  if(!usage.rows.length)return NextResponse.json({error:'تجاوزت حد الأسئلة. حاول في الدقيقة التالية. Try next minute.'},{status:429});
  if(!documentId&&/^(ما (هي )?نواقص الجودة|نسبة جاهزية الأدلة|missing evidence|evidence readiness)[؟?]?$/i.test(message)){
   const {items,programs}=await workspace(user);
   const ar=/[ء-ي]/.test(message);
   const rows=programs.flatMap(p=>{
    const r=readiness(items.filter(i=>i.program===p.id));if(!r.total)return [];
    return [p.name+' · '+r.done+'/'+r.total+' ('+r.percent+'%)',...r.missing.slice(0,10).map(x=>'• '+x.title+' · '+x.year+' · '+x.term)];
   });
   return NextResponse.json({status:'answered',sources:[],reply:[ar?'تغطية الأدلة لكل الفصول المتاحة، وأول ١٠ نواقص لكل برنامج':'Coverage across accessible terms and first 10 gaps per program',...rows,ar?'[فتح لوحة الجودة](/quality)':'[Quality dashboard](/quality)'].join('\n\n')});
  }
  const documentIds = await publishedIds(user, documentId);
  if (!documentIds.length) return NextResponse.json({
    reply: "لا توجد نسخة معتمدة متاحة للبحث. No approved version is available.",
    status: "insufficient_evidence", sources: [],
  });
  const permitted = new Set(documentIds);
  // Recent exchanges, so follow-up questions can be understood (at most 3, trimmed).
  const history = (Array.isArray(body?.history) ? body.history : [])
    .filter((turn: unknown): turn is { question: string; answer: string } => {
      const t = turn as { question?: unknown; answer?: unknown; sourceIds?: unknown };
      return typeof t?.question === "string" && typeof t?.answer === "string"
        && Array.isArray(t.sourceIds) && t.sourceIds.length > 0 && t.sourceIds.every(id => permitted.has(id));
    })
    .slice(-3)
    .map((turn: { question: string; answer: string }) => ({
      question: turn.question.slice(0, 1000),
      answer: turn.answer.slice(0, 2000),
    }));

  try {
    const result = await aiService<AgentAnswer>("/ask", { json: { question: message, documentIds, history, viewerId:user.id } });
    const current = new Set(await publishedIds(user, documentId));
    if (documentIds.some(id => !current.has(id)) || result.sources.some(s => !permitted.has(s.documentId))) {
      return NextResponse.json({ error: "تغيّرت النسخ المتاحة. أعد السؤال." }, {status:409});
    }
    const refs=result.sources.map(s=>s.documentId);
    const revisions=refs.length?(await db.execute<{id:string;revision:number}>(sql`select id,revision from documents where id in (select jsonb_array_elements_text(${JSON.stringify(refs)}::jsonb)::uuid)`)).rows:[];
    const sources=result.sources.map(s=>({...s,revision:revisions.find(x=>x.id===s.documentId)?.revision}));
    if(body.save===true&&sources.length&&result.status==='answered'){
      await db.execute(sql`insert into assistant_turns(user_id,question,answer,citations) values(${user.id},${message},${result.answer},${JSON.stringify(sources)}::jsonb)`)
    }
    return NextResponse.json({reply:result.answer,status:result.status,sources});
  } catch (err) {
    if (err instanceof AiServiceError) {
      return NextResponse.json({ error: err.message }, { status: err.status === 503 ? 503 : 502 });
    }
    throw err;
  }
}
