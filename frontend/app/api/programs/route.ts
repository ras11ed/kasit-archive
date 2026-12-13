import { NextResponse, connection } from "next/server";
import { and, eq, getTableColumns } from "drizzle-orm";

import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { academicPrograms, userPrograms } from "@/lib/db/schema";

// Active programs the current user may upload to.
export async function GET() {
  await connection();

  let user;

  try {
    user = await getCurrentUser();
  } catch (error) {
    if (error instanceof Error && error.message === "ACCOUNT_DISABLED") {
      return NextResponse.json({ error: "Your account is disabled." }, { status: 403 });
    }

    throw error;
  }

  if (!user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const columns = getTableColumns(academicPrograms);
  const isActive = eq(academicPrograms.isActive, true);

  const programs =
    user.globalRole === "system_admin"
      ? await db.select(columns).from(academicPrograms).where(isActive)
      : await db
          .select(columns)
          .from(academicPrograms)
          .innerJoin(userPrograms, eq(userPrograms.programId, academicPrograms.id))
          .where(and(isActive, eq(userPrograms.userId, user.id)));

  return NextResponse.json({ programs });
}
