"use client";
import FikrMark from "./FikrMark";
import Image from "next/image";
import { ArrowLeft, LockKeyhole, Moon, Sun } from "lucide-react";
import { usePreference } from "./AppShell";
export default function LandingView() {
  const [lang, setLang] = usePreference<"ar" | "en">("lang", "ar");
  const [theme, setTheme] = usePreference<"dark" | "light">("theme", "light");
  const ar = lang === "ar",
    dark = theme === "dark";
  const t = (a: string, b: string) => (ar ? a : b);
  const school = t(
    "كلية الملك عبدالله الثاني لتكنولوجيا المعلومات",
    "King Abdullah II School of Information Technology",
  );
  const university = t("الجامعة الأردنية", "University of Jordan");
  return (
    <div className={dark ? "dark" : ""} dir={ar ? "rtl" : "ltr"} lang={lang}>
      <main className="university-line grid min-h-dvh bg-white text-[#102f4b] lg:grid-cols-[minmax(420px,44%)_1fr] dark:bg-[#081726] dark:text-slate-100">
        <div className="flex flex-col px-6 py-5 sm:px-12 lg:px-[4vw] lg:py-10">
          <header className="flex items-center gap-3">
            <Image
              unoptimized
              src="/uj-logo.png.jfif"
              width={52}
              height={52}
              alt={university}
              className="rounded-xl bg-white object-contain"
            />
            <div>
              <p className="text-base font-black">{university}</p>
              <p
                className="mt-0.5 text-[11px] font-bold tracking-[.16em] text-blue-600 dark:text-blue-300"
                dir="ltr"
              >
                KASIT ARCHIVE
              </p>
            </div>
            <button
              className="campus-tool ms-auto text-sm font-bold"
              onClick={() => setLang(ar ? "en" : "ar")}
            >
              {ar ? "EN" : "عربي"}
            </button>
            <button
              className="campus-tool"
              aria-label={t("المظهر", "Theme")}
              onClick={() => setTheme(dark ? "light" : "dark")}
            >
              {dark ? <Sun size={18} /> : <Moon size={18} />}
            </button>
          </header>
          <div className="mx-auto my-auto w-full max-w-md py-10 sm:py-14">
            <div className="mb-6 h-1 w-12 rounded bg-blue-600" />
            <h1 className="text-3xl leading-snug font-black sm:text-4xl">
              {t("الأرشيف الأكاديمي", "Academic archive")}
            </h1>
            <p className="mt-3 text-base leading-8 font-semibold text-slate-600 dark:text-slate-300">
              {school}
            </p>
            <p className="mt-6 flex items-center gap-3 rounded-2xl border border-blue-100 bg-blue-50/60 p-4 text-sm leading-7 text-slate-700 dark:border-blue-900 dark:bg-blue-950/40 dark:text-slate-200">
              <FikrMark small />
              {t(
                "سجّل الدخول لرفع المستندات ومراجعتها والبحث في الأرشيف مع فِكر.",
                "Sign in to upload and review documents, or search the archive with Fikr.",
              )}
            </p>
            <a
              href="/auth/login"
              className="mt-8 flex w-full items-center justify-between rounded-xl bg-blue-600 px-5 py-4 text-base font-extrabold text-white shadow-lg shadow-blue-600/15 transition hover:bg-blue-700 dark:bg-blue-600"
            >
              {t("تسجيل الدخول", "Sign in")}
              <ArrowLeft size={20} className="ltr:rotate-180" />
            </a>
            <a
              href="/auth/login?screen_hint=signup"
              className="mt-3 block rounded-xl border border-slate-200 p-3 text-center text-sm font-bold transition hover:bg-blue-50 dark:border-slate-700 dark:hover:bg-slate-800"
            >
              {t("تفعيل حساب جديد", "Activate a new account")}
            </a>
          </div>
          <footer className="flex items-center gap-2 pb-2 text-xs leading-6 text-slate-500 dark:text-slate-400">
            <LockKeyhole size={15} />
            {t(
              "الدخول مخصّص لأصحاب الحسابات المخوّلة.",
              "Access is limited to authorized accounts.",
            )}
          </footer>
        </div>
        <div className="relative min-h-56 overflow-hidden bg-[#102f4b] lg:min-h-full">
          <Image
            unoptimized
            priority
            fill
            src="/kasit-bg.jpg.webp"
            alt={school}
            className="object-cover object-[42%_center]"
          />
          <div className="absolute inset-0 bg-linear-to-t from-[#071f37]/95 via-[#102f4b]/5 to-transparent" />
          <div className="absolute inset-x-0 bottom-0 flex items-center gap-4 p-7 text-white sm:p-12">
            <span className="h-10 w-1 bg-[#e4bb77]" />
            <div>
              <strong className="block text-2xl font-extrabold tracking-wide">
                KASIT
              </strong>
              <p className="text-sm text-white/90">
                {t("الجامعة الأردنية · عمّان", "University of Jordan · Amman")}
              </p>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
