import { NextResponse } from "next/server";

import { syncUser } from "./sync-user";

export type CurrentUser = NonNullable<Awaited<ReturnType<typeof syncUser>>>;

export async function getCurrentUser() {
  return syncUser();
}

/**
 * For route handlers: the signed-in, active user, or an error response.
 * Pass `admin` to require system_admin.
 */
export async function requireUser(
  options: { admin?: boolean } = {}
): Promise<{ user: CurrentUser; error?: never } | { user?: never; error: NextResponse }> {
  let user;

  try {
    user = await syncUser();
  } catch (error) {
    if (error instanceof Error && error.message === "ACCOUNT_DISABLED") {
      return { error: NextResponse.json({ error: "Your account is disabled." }, { status: 403 }) };
    }

    throw error;
  }

  if (!user) {
    return { error: NextResponse.json({ error: "Authentication required." }, { status: 401 }) };
  }

  if (options.admin && user.globalRole !== "system_admin") {
    return { error: NextResponse.json({ error: "Administrator access required." }, { status: 403 }) };
  }

  return { user };
}
