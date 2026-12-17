import {pdfSelection,mimeFor} from '@/lib/file-info';
import {createHash} from 'crypto';
import { randomUUID } from 'node:crypto';
import { PutObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { sql } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth';
import { workflowScope, UUID } from '@/lib/access';
import { db } from '@/lib/db';
import { aiConfigured, aiService, aiUnavailable } from '@/lib/ai-service';
import { SUPPORTED_EXTENSIONS, startProcessing } from '@/lib/processing';
import { r2, R2_BUCKET_NAME } from '@/lib/storage/r2';

export async function POST(request: Request, ctx: RouteContext<'/api/documents/[id]/versions'>) {
  const {user,error} = await requireUser();
  if (error) return error;
  const {id} = await ctx.params;
  if (!aiConfigured) return NextResponse.json({error:aiUnavailable},{status:503});
  const conflict = () => NextResponse.json({error:'تأكد من صلاحياتك ومن عدم وجود إصدار أحدث.'},{status:409});
  if (!UUID.test(id)) return conflict();
  const eligible = sql`select document_id from ${workflowScope(user)} allowed
    where document_id=${id}::uuid and published and can_revise`;
  if (!(await db.execute(eligible)).rows.length) return conflict();

  const form = await request.formData();
  const file = form.get('file');
  const edit = form.get('mode') === 'text';
  if (edit ? file !== null : !(file instanceof File) || !file.size || file.size > 30*1024*1024 ||
      file.name.length > 255 || !SUPPORTED_EXTENSIONS.some(ext => file.name.toLowerCase().endsWith(ext))) {
    return NextResponse.json({error:'اختر ملفًا مدعومًا بحد أقصى 30 ميغابايت.'},{status:400});
  }
  const next = randomUUID();
  const input = file instanceof File ? file : null;
  const pdf=pdfSelection(form,input?.name??'');
  if(!pdf.success)return NextResponse.json({error:"Invalid PDF mode"},{status:400});
  const key = input ? `documents/${id}/${next}.${input.name.split('.').pop()!.toLowerCase()}` : null;
  const data = input && Buffer.from(await input.arrayBuffer());
  const mime = input ? mimeFor(input.name) : null;
  if (data && key) await r2.send(new PutObjectCommand({
    Bucket:R2_BUCKET_NAME, Key:key, Body:data, ContentType:mime!,
  }));
  // The unique series/revision constraint arbitrates simultaneous uploads.
  // Copy the original scope server-side, including any withdrawn destinations.
  try {
    const inserted = await db.execute(sql`
      with draft as (
        insert into documents(id,archive_id,revision,file_name,file_type,file_size,storage_path,uploaded_by,metadata,content_hash)
        select ${next}::uuid,archive_id,revision+1,coalesce(${input?.name ?? null},file_name),
          coalesce(${mime},file_type),coalesce(${input?.size ?? null}::bigint,file_size),
          coalesce(${key},storage_path),${user.id}::uuid,metadata,coalesce(${data?createHash("sha256").update(data).digest("hex"):null},content_hash)
        from documents where id in (${eligible})
        returning id
      )
      insert into document_programs(document_id,program_id)
      select draft.id,p.program_id from draft cross join document_programs p where p.document_id=${id}::uuid
      returning document_id
    `);
    if (!inserted.rows.length) {
      if (key) await r2.send(new DeleteObjectCommand({Bucket:R2_BUCKET_NAME,Key:key}));
      return conflict();
    }
  } catch (err) {
    const e = err as {code?:string;cause?:{code?:string}};
    if ((e.cause?.code ?? e.code) !== '23505') throw err;
    if (key) await r2.send(new DeleteObjectCommand({Bucket:R2_BUCKET_NAME,Key:key}));
    return conflict();
  }
  if (input && data) await startProcessing(next,input.name,data,pdf.data);
  else {
    try {
      await aiService(`/documents/${next}/revision`,{json:{}});
    } catch {
      // A failed fork never replaces the approved revision or removes its original.
      const removed = await db.execute(sql`delete from documents where id=${next}::uuid and status='uploaded' returning id`);
      if (removed.rows.length) return NextResponse.json({error:'تعذر نسخ النص المعتمد. يمكنك رفع ملف بديل كإصدار جديد.'},{status:409});
    }
  }
  return NextResponse.json({id:next},{status:201});
}
