import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";

import { requireUser } from "@/lib/auth";
import { UUID } from "@/lib/access";
import { db } from "@/lib/db";
import { academicPrograms, departments, userPrograms } from "@/lib/db/schema";

const ROLES = ["department_head", "authorized_doctor"] as const;

// Body: { programId, role } — assigns the user to a program (or changes their role in it).
export async function PUT(request: Request, ctx: RouteContext<"/api/admin/users/[id]/programs">) {
  const { error } = await requireUser({ admin: true });
  if (error) return error;

  const { id } = await ctx.params;
  const body = await request.json().catch(() => ({}));

  if (UUID.test(id) && body?.programId === "all" && ROLES.includes(body.role)) {
    const programs = await db.select({id:academicPrograms.id}).from(academicPrograms)
      .innerJoin(departments, eq(academicPrograms.departmentId, departments.id))
      .where(and(eq(departments.isActive,true), eq(academicPrograms.isActive,true)));
    if (!programs.length) return NextResponse.json({error:"No active programs"},{status:409});
    // Fill gaps without overwriting existing department head or doctor assignments.
    const added = await db.insert(userPrograms).values(programs.map(p =>
      ({userId:id,programId:p.id,role:body.role}))).onConflictDoNothing().returning({id:userPrograms.id});
    return NextResponse.json({ok:true,count:added.length});
  }
  if (!UUID.test(id) || !UUID.test(String(body.programId)) || !ROLES.includes(body.role)) {
    return NextResponse.json({ error: "Valid programId and role are required." }, { status: 400 });
  }

  await db
    .insert(userPrograms)
    .values({ userId: id, programId: body.programId, role: body.role })
    .onConflictDoUpdate({
      target: [userPrograms.userId, userPrograms.programId],
      set: { role: body.role },
    });

  return NextResponse.json({ ok: true });
}

// ?programId=<uuid> — removes the assignment.
export async function DELETE(request: Request, ctx: RouteContext<"/api/admin/users/[id]/programs">) {
  const { error } = await requireUser({ admin: true });
  if (error) return error;

  const { id } = await ctx.params;
  const programId = new URL(request.url).searchParams.get("programId") ?? "";

  if (!UUID.test(id) || !UUID.test(programId)) {
    return NextResponse.json({ error: "Valid programId is required." }, { status: 400 });
  }

  await db
    .delete(userPrograms)
    .where(and(eq(userPrograms.userId, id), eq(userPrograms.programId, programId)));

  return NextResponse.json({ ok: true });
}
