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
  documents,
  documentPrograms,
} from "@/lib/db/schema";
import { r2, R2_BUCKET_NAME } from "@/lib/storage/r2";

const MAX_FILE_SIZE = 30 * 1024 * 1024;

export async function POST(request: Request) {
  let storageKey: string | null = null;
  let documentId: string | null = null;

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
    const target = departmentId ?? programId;
    if (formData.getAll("departmentId").length + formData.getAll("programId").length !== 1 ||
        typeof target !== "string" || (!allDepartments && !UUID.test(target))) {
      return NextResponse.json({ error: "Choose exactly one upload destination." }, { status: 400 });
    }

    // Resolve every active destination before checking access to the full set.
    const programs = await db
      .select({ assignment: userPrograms.id, id: academicPrograms.id })
      .from(academicPrograms)
      .innerJoin(departments, eq(departments.id, academicPrograms.departmentId))
      .leftJoin(userPrograms, and(eq(userPrograms.programId, academicPrograms.id), eq(userPrograms.userId, user.id)))
      .where(and(
        eq(departments.isActive, true),
        eq(academicPrograms.isActive, true),
        allDepartments ? undefined : eq(departmentId ? departments.id : academicPrograms.id, target)
      ));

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
    if(!meta.success||file.name.length>255)return NextResponse.json({error:"تحقق من بيانات الملف والسنة الدراسية. Invalid metadata."},{status:400});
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

    // 10. Save document metadata in Neon
    const [newDocument] = await db
      .insert(documents)
      .values({contentHash, metadata:meta.data,
        fileName: file.name,
        fileType: mimeFor(file.name),
        fileSize: file.size,
        storagePath: storageKey,
        uploadedBy: user.id,
        status: "uploaded",
      })
      .returning({ id: documents.id });

    if (!newDocument) {
      throw new Error("Failed to create document record.");
    }

    documentId = newDocument.id;

    // 11. One document, linked to all selected programs.
    await db.insert(documentPrograms).values(
      programs.map((p) => ({ documentId: newDocument.id, programId: p.id }))
    );

    // 12. Start extraction in the background (failures are recorded on the document)
    const uploadedId = documentId;
    const storagePath = storageKey;
    documentId = null;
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
          storagePath,
          programId,
          departmentId,
          programIds: programs.map((p) => p.id),
        },
      },
      { status: 201 }
    );
  } catch (error) {
    console.error("Upload API error:", error);

    // Roll back database records if necessary
    if (documentId) {
      try {
        await db
          .delete(documentPrograms)
          .where(eq(documentPrograms.documentId, documentId));

        await db
          .delete(documents)
          .where(eq(documents.id, documentId));
      } catch (rollbackError) {
        console.error("Database rollback failed:", rollbackError);
      }
    }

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
