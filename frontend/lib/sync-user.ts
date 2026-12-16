import { and, eq } from "drizzle-orm";
import { auth0 } from "./auth0";
import { db } from "./db";
import { users } from "./db/schema";

export class AccountError extends Error {}

export async function syncUser() {
  const session = await auth0.getSession();
  if (!session?.user) return null;

  const sub = session.user.sub;
  const email = session.user.email?.trim().toLowerCase();
  if (!sub || !email || session.user.email_verified !== true || sub.startsWith("pending:")) {
    throw new AccountError("أكّد بريدك عبر Auth0 ثم سجّل الخروج وادخل مجددًا. Verify your email and sign in again.");
  }

  const lookup = async () => (await db.select().from(users).where(eq(users.email, email)).limit(1))[0];
  let user = await lookup();
  if (user?.isActive && user.auth0Id.startsWith("pending:")) {
    // Compare-and-set prevents two different identities from claiming one invitation.
    const [claimed] = await db.update(users)
      .set({ auth0Id: sub, name: (session.user.name || email).slice(0, 255) })
      .where(and(eq(users.id, user.id), eq(users.auth0Id, user.auth0Id), eq(users.isActive, true)))
      .returning();
    user = claimed ?? await lookup();
  }
  if (!user || user.auth0Id !== sub || !user.isActive) {
    throw new AccountError("الحساب غير مفعّل لهذا البريد. تواصل مع مدير النظام. Contact your administrator for access.");
  }
  return user;
}
