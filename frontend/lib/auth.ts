
import { auth0 } from "./auth0";
import { db } from "./db";
import { users } from "./db/schema";
import { eq } from "drizzle-orm";

export async function getCurrentUser() {
  // 1. Get Auth0 session
  const session = await auth0.getSession();

  if (!session?.user?.sub) {
    return null;
  }

  // 2. Find user in database using Auth0 ID
  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.auth0Id, session.user.sub))
    .limit(1);

  if (!user) {
    return null;
  }

  // 3. Check account status
  if (!user.isActive) {
    throw new Error("ACCOUNT_DISABLED");
  }

  return user;
}
