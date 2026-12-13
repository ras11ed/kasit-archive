import { NextResponse, connection } from "next/server";
import { asc, eq } from "drizzle-orm";

import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { academicPrograms, userPrograms, users } from "@/lib/db/schema";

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
      globalRole: person.globalRole,
      isActive: person.isActive,
      createdAt: person.createdAt,
      programs: assignments
        .filter((a) => a.userId === person.id)
        .map(({ programId, programName, role }) => ({ id: programId, name: programName, role })),
    })),
  });
}
