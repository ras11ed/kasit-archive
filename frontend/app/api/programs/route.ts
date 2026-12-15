import { NextResponse, connection } from "next/server";
import { and, asc, eq } from "drizzle-orm";

import { requireUser } from "@/lib/auth";
import { isAdmin } from "@/lib/access";
import { db } from "@/lib/db";
import { academicPrograms, userPrograms, departments } from "@/lib/db/schema";

// Show the catalog separately from upload permissions.
export async function GET() {
  await connection();

  const { user, error } = await requireUser();
  if (error) return error;

  const programs = await db
    .select({
      assignment: userPrograms.id,
      id: academicPrograms.id,
      name: academicPrograms.name,
      degreeLevel: academicPrograms.degreeLevel,
      department: departments.code,
      departmentId: departments.id,
      departmentName: departments.name,
    })
    .from(academicPrograms)
    .innerJoin(departments, eq(departments.id, academicPrograms.departmentId))
    .leftJoin(userPrograms, and(eq(userPrograms.programId, academicPrograms.id), eq(userPrograms.userId, user.id)))
    .where(
      and(
        eq(academicPrograms.isActive, true),
        eq(departments.isActive, true)
      )
    )
    .orderBy(asc(departments.code), asc(academicPrograms.name));

  return NextResponse.json({
    programs: programs.map(({ assignment, ...p }) => ({
      ...p,
      canUpload: isAdmin(user) || assignment !== null,
    })),
  });
}
