import { NextResponse, connection } from "next/server";
import { eq,and } from "drizzle-orm";

import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { academicPrograms, departments, userPrograms } from "@/lib/db/schema";

export async function GET() {
  await connection();

  const { user, error } = await requireUser();
  if (error) return error;

  const programs = await db
    .select({ id: academicPrograms.id, name: academicPrograms.name, role: userPrograms.role })
    .from(userPrograms)
    .innerJoin(academicPrograms, eq(academicPrograms.id, userPrograms.programId))
    .innerJoin(departments,eq(academicPrograms.departmentId,departments.id))
    .where(and(eq(userPrograms.userId, user.id),eq(academicPrograms.isActive,true),eq(departments.isActive,true)));

  return NextResponse.json({
    user: { id: user.id, name: user.name, email: user.email, globalRole: user.globalRole },
    programs,
  });
}
