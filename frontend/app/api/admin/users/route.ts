import { NextResponse, connection } from "next/server";
import { and, asc, eq } from "drizzle-orm";

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { academicPrograms, departments, userPrograms, users } from "@/lib/db/schema";

export async function GET() {
  await connection();

  const { error } = await requireUser({ admin: true });
  if (error) return error;

  const people = await db.select().from(users).orderBy(asc(users.name));
  const assignments = await db
    .select({
      userId: userPrograms.userId,
      programId: userPrograms.programId,
      programName: academicPrograms.name,
      role: userPrograms.role,
    })
    .from(userPrograms)
    .innerJoin(academicPrograms, eq(academicPrograms.id, userPrograms.programId));

  return NextResponse.json({
    users: people.map((person) => ({
      id: person.id,
      name: person.name,
      email: person.email,
      pending: person.auth0Id.startsWith("pending:"),
      globalRole: person.globalRole,
      isActive: person.isActive,
      createdAt: person.createdAt,
      programs: assignments
        .filter((a) => a.userId === person.id)
        .map(({ programId, programName, role }) => ({ id: programId, name: programName, role })),
    })),
  });
}

const invitation = z.object({
  email: z.string().trim().toLowerCase().max(255).email(),
  departmentId: z.union([z.uuid(), z.literal("all")]),
  programId: z.uuid().nullable(),
  role: z.enum(["department_head", "authorized_doctor"]),
}).strict();

export async function POST(request: Request) {
  const { error } = await requireUser({ admin: true });
  if (error) return error;
  const parsed = invitation.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "تحقق من البريد والقسم والدور." }, { status: 400 });
  const { email, departmentId, programId, role } = parsed.data;
  if (departmentId === "all" && programId !== null) return NextResponse.json({error:"Invalid scope"},{status:400});
  const programs = await db.select({ id: academicPrograms.id }).from(academicPrograms)
    .innerJoin(departments, eq(academicPrograms.departmentId, departments.id))
    .where(and(departmentId === "all" ? undefined : eq(departments.id, departmentId), eq(departments.isActive, true),
      eq(academicPrograms.isActive, true), programId ? eq(academicPrograms.id, programId) : undefined));
  if (!programs.length) return NextResponse.json({ error: "لا يوجد برنامج فعّال مطابق." }, { status: 400 });

  const id = randomUUID();
  try {
    await db.batch([
      db.insert(users).values({ id, email, name: email, auth0Id: "pending:" + id, globalRole: "user" }),
      db.insert(userPrograms).values(programs.map(p => ({ userId: id, programId: p.id, role }))),
    ]);
  } catch (err) {
    const cause = err as { code?: string; cause?: { code?: string } };
    if ((cause.cause?.code ?? cause.code) === "23505") {
      return NextResponse.json({ error: "البريد موجود بالفعل. عدّل صلاحياته من القائمة. Email already registered." }, { status: 409 });
    }
    throw err;
  }
  return NextResponse.json({ id, count: programs.length }, { status: 201 });
}
