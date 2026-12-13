import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";

import { requireUser } from "@/lib/auth";
import { UUID } from "@/lib/access";
import { db } from "@/lib/db";
import { userPrograms } from "@/lib/db/schema";

const ROLES = ["department_head", "authorized_doctor"] as const;

// Body: { programId, role } — assigns the user to a program (or changes their role in it).
export async function PUT(request: Request, ctx: RouteContext<"/api/admin/users/[id]/programs">) {
  const { error } = await requireUser({ admin: true });
  if (error) return error;

  const { id } = await ctx.params;
  const body = await request.json().catch(() => ({}));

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
