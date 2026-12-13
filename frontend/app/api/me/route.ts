import { NextResponse, connection } from "next/server";
import { eq } from "drizzle-orm";

import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { academicPrograms, userPrograms } from "@/lib/db/schema";

export async function GET() {
  await connection();

  const { user, error } = await requireUser();
  if (error) return error;

  const programs = await db
    .select({ id: academicPrograms.id, name: academicPrograms.name, role: userPrograms.role })
    .from(userPrograms)
    .innerJoin(academicPrograms, eq(academicPrograms.id, userPrograms.programId))
    .where(eq(userPrograms.userId, user.id));

  return NextResponse.json({
    user: { id: user.id, name: user.name, email: user.email, globalRole: user.globalRole },
    programs,
  });
}
