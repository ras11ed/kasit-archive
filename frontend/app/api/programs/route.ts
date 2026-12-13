import { NextResponse, connection } from "next/server";
import { and, asc, eq, inArray } from "drizzle-orm";

import { requireUser } from "@/lib/auth";
import { memberProgramIds } from "@/lib/access";
import { db } from "@/lib/db";
import { academicPrograms, departments } from "@/lib/db/schema";

// Active programs the current user may upload to (all of them for administrators).
export async function GET() {
  await connection();

  const { user, error } = await requireUser();
  if (error) return error;

  const programIds = await memberProgramIds(user);
  if (programIds?.length === 0) return NextResponse.json({ programs: [] });

  const programs = await db
    .select({
      id: academicPrograms.id,
      name: academicPrograms.name,
      degreeLevel: academicPrograms.degreeLevel,
      department: departments.code,
    })
    .from(academicPrograms)
    .innerJoin(departments, eq(departments.id, academicPrograms.departmentId))
    .where(
      and(
        eq(academicPrograms.isActive, true),
        programIds ? inArray(academicPrograms.id, programIds) : undefined
      )
    )
    .orderBy(asc(departments.code), asc(academicPrograms.name));

  return NextResponse.json({ programs });
}
