import { eq } from "drizzle-orm";

import { auth0 } from "./auth0";
import { db } from "./db";
import { users } from "./db/schema";

function adminEmails() {
  return new Set(
    (process.env.ADMIN_EMAILS ?? "")
      .split(",")
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean)
  );
}

// Returns the database user for the Auth0 session, creating it on first login.
export async function syncUser() {
  const session = await auth0.getSession();

  if (!session?.user) {
    return null;
  }

  const auth0Id = session.user.sub;
  const email = session.user.email?.toLowerCase();

  if (!auth0Id || !email) {
    throw new Error("Auth0 user ID or email is missing");
  }

  const promote = adminEmails().has(email);

  let [user] = await db
    .select()
    .from(users)
    .where(eq(users.auth0Id, auth0Id))
    .limit(1);

  if (!user) {
    [user] = await db
      .insert(users)
      .values({
        auth0Id,
        email,
        name: session.user.name || email,
        globalRole: promote ? "system_admin" : "user",
      })
      .returning();
  } else if (promote && user.globalRole !== "system_admin") {
    [user] = await db
      .update(users)
      .set({ globalRole: "system_admin" })
      .where(eq(users.id, user.id))
      .returning();
  }

  if (!user.isActive) {
    throw new Error("ACCOUNT_DISABLED");
  }

  return user;
}
