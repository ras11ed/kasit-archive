import { NextResponse } from "next/server";
import { and, eq, notLike } from "drizzle-orm";

import { requireUser } from "@/lib/auth";
import { UUID } from "@/lib/access";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";

// Body: { globalRole?: "system_admin" | "user", isActive?: boolean }
export async function PATCH(request: Request, ctx: RouteContext<"/api/admin/users/[id]">) {
  const { user, error } = await requireUser({ admin: true });
  if (error) return error;

  const { id } = await ctx.params;
  if (!UUID.test(id)) return NextResponse.json({ error: "User not found." }, { status: 404 });

  const body = (await request.json().catch(() => null)) ?? {};
  const changes: Partial<{ globalRole: "system_admin" | "user"; isActive: boolean }> = {};

  if (body.globalRole === "system_admin" || body.globalRole === "user") changes.globalRole = body.globalRole;
  if (typeof body.isActive === "boolean") changes.isActive = body.isActive;

  if (Object.keys(changes).length === 0) {
    return NextResponse.json({ error: "Nothing to update." }, { status: 400 });
  }

  if (id === user.id && (changes.globalRole === "user" || changes.isActive === false)) {
    return NextResponse.json({ error: "You cannot remove your own administrator access." }, { status: 400 });
  }

  const [updated] = await db.update(users).set(changes).where(and(
    eq(users.id, id),
    changes.globalRole === "system_admin" ? notLike(users.auth0Id, "pending:%") : undefined
  )).returning({ id: users.id });
  if (!updated) return NextResponse.json({ error: "User not found." }, { status: 404 });

  return NextResponse.json({ ok: true });
}
