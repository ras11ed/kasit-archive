import {pdfSelection,mimeFor,metadataSchema} from '@/lib/file-info';

import { NextResponse } from "next/server";
import {
  PutObjectCommand,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";
import { createHash, randomUUID } from "crypto";
import { sql, eq, and } from "drizzle-orm";

import { scope, isAdmin, UUID } from "@/lib/access";
import { requireUser } from "@/lib/auth";
import { aiConfigured, aiUnavailable } from "@/lib/ai-service";
import { SUPPORTED_EXTENSIONS, startProcessing } from "@/lib/processing";
import { db } from "@/lib/db";
import {
  academicPrograms,
  userPrograms,
  departments,
} from "@/lib/db/schema";
import { r2, R2_BUCKET_NAME } from "@/lib/storage/r2";

const MAX_FILE_SIZE = 30 * 1024 * 1024;

export async function POST(request: Request) {
  let storageKey: string | null = null;


  try {
    // 1. Authenticate user
    const { user, error } = await requireUser();
    if (error) return error;
    if (!aiConfigured) return NextResponse.json({ error: aiUnavailable }, { status: 503 });

    // 2. Validate request Content-Type
    const contentType = request.headers.get("content-type");

    if (!contentType?.includes("multipart/form-data")) {
      return NextResponse.json(
        { error: "Request must use multipart/form-data." },
        { status: 400 }
      );
    }

    // 3. Read form data
    const formData = await request.formData();

    const file = formData.get("file");
    const programId = formData.get("programId");

    if (!(file instanceof File)) {
      return NextResponse.json(
        { error: "No file was provided." },
        { status: 400 }
      );
    }

    const departmentId = formData.get("departmentId");
    const allDepartments = departmentId === "all";
    const mine=departmentId==="mine";
    const target = departmentId ?? programId;
    if (formData.getAll("departmentId").length + formData.getAll("programId").length !== 1 ||
        typeof target !== "string" || (!allDepartments && !mine && !UUID.test(target))) {
      return NextResponse.json({ error: "Choose exactly one upload destination." }, { status: 400 });
    }

    // Resolve every active destination before checking access to the full set.
    const catalog = await db
      .select({ assignment: userPrograms.id, id: academicPrograms.id })
      .from(academicPrograms)
      .innerJoin(departments, eq(departments.id, academicPrograms.departmentId))
      .leftJoin(userPrograms, and(eq(userPrograms.programId, academicPrograms.id), eq(userPrograms.userId, user.id)))
      .where(and(
        eq(departments.isActive, true),
        eq(academicPrograms.isActive, true),
        allDepartments || mine ? undefined : eq(departmentId ? departments.id : academicPrograms.id, target)
      ));

    const programs=mine?catalog.filter(p=>p.assignment||isAdmin(user)):catalog;
    // Never broaden a shared upload if assignments changed since the user picked the destination.
    const shown=formData.getAll("expectedProgramId");
    if ((mine||shown.length) && (shown.length!==programs.length||programs.some(p=>!shown.includes(p.id)))) {
      return NextResponse.json({error:"تغيّرت التخصصات المتاحة. حدّث الصفحة واختر الوجهة مجددًا. Program access changed. Refresh and retry."},{status:409});
    }
    if (!programs.length) {
      return NextResponse.json({ error: "No active programs found." }, { status: 404 });
    }
    if (!isAdmin(user) && programs.some((p) => !p.assignment)) {
      return NextResponse.json({ error: "Missing upload permission for this destination." }, { status: 403 });
    }

    // 7. Validate file
    if (file.size === 0) {
      return NextResponse.json(
        { error: "The file is empty." },
        { status: 400 }
      );
    }

    if (file.size > MAX_FILE_SIZE) {
      return NextResponse.json(
        { error: "File size must not exceed 30 MB." },
        { status: 413 }
      );
    }

    const extension = file.name.includes(".")
      ? file.name.slice(file.name.lastIndexOf(".")).toLowerCase()
      : "";

    if (!SUPPORTED_EXTENSIONS.includes(extension)) {
      return NextResponse.json(
        { error: `Unsupported file type. Allowed: ${SUPPORTED_EXTENSIONS.join(", ")}` },
        { status: 415 }
      );
    }

    const pdf=pdfSelection(formData,file.name);
    if(!pdf.success)return NextResponse.json({error:"Invalid PDF mode"},{status:400});
    // 8. Generate unique storage key

    storageKey = `documents/${target}/${randomUUID()}${extension}`;

    const fileBuffer = Buffer.from(await file.arrayBuffer());

    const meta=metadataSchema.safeParse(Object.fromEntries(['type','year','term','reference','keywords'].filter(k=>formData.has(k)).map(k=>[k,formData.get(k)])));
    if (file.name.length > 255) return NextResponse.json({ error: "اسم الملف أطول من 255 حرفًا. File name too long." }, { status: 400 });
    if (!meta.success) {
      const field = meta.error.issues[0]?.path[0];
      const error = field === "year" ? "أدخل سنتين متتاليتين أو اترك العام فارغًا. Enter consecutive years or leave blank."
        : field === "term" ? "اختر الفصل الأول أو الثاني أو الصيفي. Select a valid term."
        : field === "keywords" ? "الكلمات المفتاحية تتجاوز 400 حرف. Keywords exceed 400 characters."
        : "تحقّق من نوع المستند والرقم المرجعي. Check document type and reference.";
      return NextResponse.json({ error, field }, { status: 400 });
    }
    const contentHash=createHash('sha256').update(fileBuffer).digest('hex');
    if(formData.get('allowDuplicate')!=='yes'){
     const dup=await db.execute(sql`select 1 from documents d join ${scope(user)} a on a.document_id=d.id
      where d.content_hash=${contentHash} and not a.withdrawn and (a.published or d.uploaded_by=${user.id})
      and a.program_id in (select jsonb_array_elements_text(${JSON.stringify(programs.map(p=>p.id))}::jsonb)::uuid) limit 1`);
     if(dup.rows.length)return NextResponse.json({error:"يوجد ملف مطابق في الوجهة. Duplicate file in this destination."},{status:409});
    }
    // 9. Upload file to Cloudflare R2
    await r2.send(
      new PutObjectCommand({
        Bucket: R2_BUCKET_NAME,
        Key: storageKey,
        Body: fileBuffer,
        ContentLength: file.size,
        ContentType: mimeFor(file.name),
      })
    );

    // Check permissions again after storage I/O. Commit the record and all
    // destinations in one statement so a reviewer never sees a partial scope.
    const uploadedId=randomUUID();
    const inserted=await db.execute(sql`with permitted as (
      select p.id from academic_programs p
      join departments dep on dep.id=p.department_id and dep.is_active
      join users u on u.id=${user.id}::uuid and u.is_active
      left join user_programs up on up.user_id=u.id and up.program_id=p.id
      where p.is_active and (u.global_role='system_admin' or up.id is not null)
        and p.id in (select jsonb_array_elements_text(${JSON.stringify(programs.map(p=>p.id))}::jsonb)::uuid)
    ), added as (
      insert into documents(id,content_hash,metadata,file_name,file_type,file_size,storage_path,uploaded_by,status)
      select ${uploadedId}::uuid,${contentHash},${JSON.stringify(meta.data)}::jsonb,${file.name},${mimeFor(file.name)},${file.size},${storageKey},${user.id}::uuid,'uploaded'
      where (select count(*) from permitted)=${programs.length}
      returning id
    )
    insert into document_programs(document_id,program_id)
      select added.id,permitted.id from added cross join permitted returning document_id`);
    if(!inserted.rows.length){
      await r2.send(new DeleteObjectCommand({Bucket:R2_BUCKET_NAME,Key:storageKey}));
      return NextResponse.json({error:"تغيّرت صلاحيات الرفع. تحقق من التخصصات وأعد المحاولة. Upload permissions changed."},{status:409});
    }
    storageKey = null;
    await startProcessing(uploadedId, file.name, fileBuffer,pdf.data);

    // 13. Return success
    return NextResponse.json(
      {
        message: "File uploaded successfully.",
        document: {
          id: uploadedId,
          fileName: file.name,
          fileType: mimeFor(file.name),
          fileSize: file.size,
          programId,
          departmentId,
          programIds: programs.map((p) => p.id),
        },
      },
      { status: 201 }
    );
  } catch (error) {
    console.error("Upload API error:", error);

    // Delete uploaded object if a later step failed
    if (storageKey) {
      try {
        await r2.send(
          new DeleteObjectCommand({
            Bucket: R2_BUCKET_NAME,
            Key: storageKey,
          })
        );
      } catch (cleanupError) {
        console.error("R2 cleanup failed:", cleanupError);
      }
    }

    return NextResponse.json(
      { error: "Failed to upload and save the document." },
      { status: 500 }
    );
  }
}
