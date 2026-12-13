
import { auth0 } from "./auth0";
import { db } from "./db";
import { users } from "./db/schema";
import { eq } from "drizzle-orm";

export async function syncUser() {
  // 1. Get the authenticated user from Auth0
  const session = await auth0.getSession();

  if (!session?.user) {
    return null;
  }

  // 2. Get Auth0 user information
  const auth0Id = session.user.sub;
  const email = session.user.email;

  // 3. Validate required information
  if (!auth0Id || !email) {
    throw new Error("Auth0 user ID or email is missing");
  }

  // 4. Get user's name
  const name = session.user.name || email;

  // 5. Find existing user in database
  const [existingUser] = await db
    .select()
    .from(users)
    .where(eq(users.auth0Id, auth0Id))
    .limit(1);

  // 6. Check existing user's account status
  if (existingUser) {
    if (!existingUser.isActive) {
      throw new Error("ACCOUNT_DISABLED");
    }

    return existingUser;
  }

  // 7. Create new user
  const [newUser] = await db
    .insert(users)
    .values({
      auth0Id,
      email,
      name,
    })
    .returning();

  return newUser;
}
