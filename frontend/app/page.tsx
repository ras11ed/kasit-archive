import LandingView from "@/components/LandingView";
import { AccountError, syncUser } from "@/lib/sync-user";
import { connection } from "next/server";
import { redirect } from "next/navigation";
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
    if (error instanceof AccountError) {
      return (
        <main className="flex min-h-screen flex-col items-center justify-center gap-4">
          <h1 className="text-3xl font-bold">KASIT Archive</h1>

          <h2 className="text-xl font-semibold text-red-600">
            الوصول غير متاح
          </h2>

          <p>
            {error.message}
          </p>

          {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- Auth0 needs full navigation */}
          <a
            href="/auth/logout"
            className="rounded-lg bg-gray-700 px-6 py-3 text-white"
          >
            تسجيل الخروج / Logout
          </a>
        </main>
      );
    }

    throw error;
  }

  if (!user) {
    return <LandingView />;
  }

  redirect("/dashboard");
}
