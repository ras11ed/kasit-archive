"use client";

import Image from "next/image";
import { useRef } from "react";
import { usePreference } from "./AppShell";

const tool = "rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-bold hover:bg-blue-50 sm:px-4 sm:text-sm dark:border-slate-600 dark:bg-slate-800 dark:hover:bg-slate-700";

export default function LandingView() {
  const [lang, setLang] = usePreference<"ar" | "en">("lang", "ar");
  const [theme, setTheme] = usePreference<"dark" | "light">("theme", "light");
  const about = useRef<HTMLDialogElement>(null);
  const privacy = useRef<HTMLDialogElement>(null);
  const ar = lang === "ar";
  const dark = theme === "dark";
  const t = (a: string, b: string) => (ar ? a : b);
  const school = t("كلية الملك عبدالله الثاني لتكنولوجيا المعلومات", "King Abdullah II School of Information Technology");
  const university = t("الجامعة الأردنية", "The University of Jordan");
  const info = [
    {
      ref: about,
      title: t("عن المنصة", "About"),
      text: t("تتيح المنصة لموظفي الكلية المخوّلين رفع المستندات ومراجعتها وأرشفتها والبحث فيها بمساعدة فِكر.",
        "Authorized faculty and staff can upload, review and archive documents, then search them with Fikr."),
    },
    {
      ref: privacy,
      title: t("الشروط والخصوصية", "Terms & Privacy"),
      text: t("استخدم حسابك الشخصي فقط، ولا ترفع أو تشارك مستندات دون تصريح. يحدّد مدير النظام البرامج المتاحة لحسابك. تواصل معه إذا احتجت إلى تعديل صلاحياتك.",
        "Use your own account and only upload or share documents you are authorized to handle. Your administrator manages program access. Contact them to request changes."),
    },
  ];

  return (
    <div className={dark ? "dark" : ""} dir={ar ? "rtl" : "ltr"} lang={lang}>
      <div className="flex min-h-dvh flex-col bg-white text-slate-900 ltr:font-[Arial,sans-serif] dark:bg-slate-950 dark:text-slate-50">
        <header className="z-10 flex min-h-18 items-center gap-2 px-[3.75%] py-3 shadow-sm sm:min-h-22 sm:gap-3">
          <Image unoptimized src="/uj-logo.png.jfif" width={46} height={46} alt=""
            className="size-9 rounded-xl border border-slate-200 bg-white object-contain p-1 shadow-sm sm:size-12" />
          <div className="me-auto">
            <p dir="ltr" className="text-sm font-bold tracking-tight sm:text-xl">KASIT ARCHIVE</p>
            <p className="mt-1 text-[11px] font-bold text-blue-600 sm:text-sm dark:text-blue-300">{university}</p>
          </div>
          <button className={tool} onClick={() => setTheme(dark ? "light" : "dark")}>
            {dark ? t("فاتح", "Light") : t("داكن", "Dark")}
          </button>
          <button className={tool} lang={ar ? "en" : "ar"} onClick={() => setLang(ar ? "en" : "ar")}>
            {ar ? "English" : "العربية"}
          </button>
        </header>

        <main className="relative isolate flex flex-1 items-center overflow-hidden px-[4.7%] py-10">
          <Image unoptimized priority fill src="/kasit-bg.jpg.webp" alt=""
            className="-z-20 scale-[1.015] object-cover blur-[2px]" />
          <div className="absolute inset-0 -z-10 bg-white/65 dark:bg-slate-950/80" />
          <div className="mx-auto grid w-full max-w-[1660px] items-center gap-8 md:grid-cols-[1fr_38%] md:gap-[5%] xl:grid-cols-[1fr_33.6%]">
            <div className="text-center md:text-start">
              <p className="inline-block rounded-full border border-blue-200 bg-blue-100 px-4 py-2 text-xs font-bold text-blue-700 sm:text-sm dark:border-blue-700 dark:bg-blue-950 dark:text-blue-200">
                {school}
              </p>
              <h1 className="my-4 text-[clamp(2rem,4.25vw,5rem)] leading-tight font-bold tracking-tight" lang="en">
                <bdi dir="ltr" className="font-[Arial,sans-serif]">KASIT <span className="text-blue-600 dark:text-blue-400">ARCHIVE</span></bdi>
              </h1>
              <p className="mx-auto max-w-[36em] text-base leading-relaxed font-semibold text-slate-700 md:mx-0 xl:text-lg dark:text-slate-200">
                {t("منصة موحّدة للأرشفة الأكاديمية وضمان الجودة تدعم الاعتماد والتوثيق في الكلية.",
                  "Unified institutional academic archiving and quality assurance platform for KASIT accreditation and documentation.")}
              </p>
            </div>
            <section aria-labelledby="portal" className="mx-auto w-full max-w-lg rounded-3xl border border-white/70 bg-white/90 p-6 text-center shadow-xl shadow-slate-900/10 backdrop-blur-md xl:p-8 dark:border-slate-700 dark:bg-slate-900/95">
              <Image unoptimized src="/uj-logo.png.jfif" width={52} height={52} alt="" className="size-13 rounded bg-white object-contain" />
              <h2 id="portal" className="mt-2 mb-5 text-xl font-bold">{t("الدخول إلى البوابة", "Portal Login")}</h2>
              <a href="/auth/login" className="block rounded-xl bg-blue-600 px-4 py-3.5 font-bold text-white shadow-lg shadow-blue-600/25 transition-colors hover:bg-blue-700">
                {t("تسجيل الدخول إلى النظام", "Sign In to System")} <span aria-hidden="true">{ar ? "←" : "→"}</span>
              </a>
              <a href="/auth/login?screen_hint=signup" className="my-4 inline-block font-bold text-blue-600 hover:underline sm:text-lg dark:text-blue-300">
                {t("تفعيل حساب جديد", "Activate a new account")}
              </a>
              <p className="text-sm leading-relaxed font-semibold text-slate-600 ltr:text-xs dark:text-slate-300">
                {t("استخدم البريد الذي سجّله لك المسؤول، ثم أكّد بريدك وسجّل الدخول.",
                  "Use the email registered by your administrator, verify it, then sign in.")}
              </p>
            </section>
          </div>
        </main>

        <footer className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2 px-[3.75%] py-5 text-xs font-semibold text-slate-600 sm:justify-start dark:text-slate-300">
          {info.map(({ ref, title, text }) => (
            <div key={title}>
              <button className="hover:underline" onClick={() => ref.current?.showModal()}>{title}</button>
              <dialog ref={ref} aria-label={title} className="m-auto w-[90%] max-w-md rounded-2xl bg-white p-6 text-start text-inherit shadow-xl backdrop:bg-slate-950/50 dark:bg-slate-900">
                <h2 className="text-lg font-bold">{title}</h2>
                <p className="my-4 text-sm leading-7">{text}</p>
                <button className={tool} onClick={() => ref.current?.close()}>{t("إغلاق", "Close")}</button>
              </dialog>
            </div>
          ))}
          <p className="text-center sm:ms-auto">{t("جميع الحقوق محفوظة", "All rights reserved")} © {new Date().getFullYear()} · KASIT, {university}</p>
        </footer>
      </div>
    </div>
  );
}
