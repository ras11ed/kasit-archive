
import { syncUser } from "@/lib/sync-user";
import { connection } from "next/server";
import { Suspense } from "react";

export default function Home() {
  return (
    <Suspense
      fallback={
        <main className="flex min-h-screen items-center justify-center">
          <p>Loading KASIT Archive...</p>
        </main>
      }
    >
      <HomeContent />
    </Suspense>
  );
}

async function HomeContent() {
  await connection();

  let user;

  try {
    user = await syncUser();
  } catch (error) {
    if (
      error instanceof Error &&
      error.message === "ACCOUNT_DISABLED"
    ) {
      return (
        <main className="flex min-h-screen flex-col items-center justify-center gap-4">
          <h1 className="text-3xl font-bold">KASIT Archive</h1>

          <h2 className="text-xl font-semibold text-red-600">
            Account Disabled
          </h2>

          <p>
            Your account has been disabled. Please contact the system
            administrator.
          </p>

          <a
            href="/auth/logout"
            className="rounded-lg bg-gray-700 px-6 py-3 text-white"
          >
            Logout
          </a>
        </main>
      );
    }

    throw error;
  }

  if (!user) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-4">
        <h1 className="text-3xl font-bold">KASIT Archive</h1>

        <p>Please log in to continue.</p>

        <a
          href="/auth/login"
          className="rounded-lg bg-blue-600 px-6 py-3 text-white"
        >
          Login
        </a>
      </main>
    );
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4">
      <h1 className="text-3xl font-bold">KASIT Archive</h1>

      <h2 className="text-xl">Welcome, {user.name}</h2>

      <p>Email: {user.email}</p>

      <p>Global Role: {user.globalRole}</p>

      <a
        href="/auth/logout"
        className="rounded-lg bg-red-600 px-6 py-3 text-white"
      >
        Logout
      </a>
    </main>
  );
}
