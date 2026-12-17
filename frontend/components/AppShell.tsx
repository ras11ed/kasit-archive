"use client";
import {
  Bell,
  BookOpen,
  CalendarDays,
  ChartNoAxesCombined,
  CheckSquare,
  Files,
  FileUp,
  GraduationCap,
  Home,
  Languages,
  LogOut,
  Menu,
  Moon,
  ShieldCheck,
  Sparkles,
  Sun,
  Users,
  Workflow,
} from "lucide-react";
import Image from "next/image";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { api } from "./ui";

export interface Me {
  user: {
    id: string;
    name: string;
    email: string;
    globalRole: "system_admin" | "user";
  };
  programs: {
    id: string;
    name: string;
    role: "department_head" | "authorized_doctor";
  }[];
}

interface AppContext {
  lang: "ar" | "en";
  t: (ar: string, en: string) => string;
  me: Me | null;
  isAdmin: boolean;
}

// Preferences saved in localStorage, shared by every component that reads them.
const listeners = new Set<() => void>();
export function usePreference<T extends string>(
  key: string,
  fallback: T,
): [T, (value: T) => void] {
  const value = useSyncExternalStore(
    (onChange) => {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    () => (localStorage.getItem(key) as T | null) ?? fallback,
    () => fallback,
  );
  const set = (next: T) => {
    localStorage.setItem(key, next);
    listeners.forEach((notify) => notify());
  };
  return [value, set];
}

const Context = createContext<AppContext>({
  lang: "ar",
  t: (ar) => ar,
  me: null,
  isAdmin: false,
});

export const useApp = () => useContext(Context);

export default function AppShell({
  children,
  assistantDocument,
}: {
  children: ReactNode;
  /** Scopes the assistant to one indexed document. */
  assistantDocument?: { id: string; name: string } | null;
}) {
  const pathname = usePathname();
  const [lang, setLang] = usePreference<"ar" | "en">("lang", "ar");
  const [theme, setTheme] = usePreference<"light" | "dark">("theme", "light");
  const dark = theme === "dark";
  const [me, setMe] = useState<Me | null>(null);

  useEffect(() => {
    api<Me>("/api/me")
      .then(setMe)
      .catch(() => setMe(null));
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
  }, [dark, lang]);

  const t = useCallback(
    (ar: string, en: string) => (lang === "ar" ? ar : en),
    [lang],
  );
  const isAdmin = me?.user.globalRole === "system_admin";

  const chat = pathname === "/chat";
  const chatLink = assistantDocument
    ? `/chat?docId=${assistantDocument.id}`
    : "/chat";

  const [open, setOpen] = useState(false);
  const nav = [
    ["/overview", t("نظرة عامة", "Overview"), Home],
    ["/dashboard", t("مكتبة الملفات", "Library"), Files],
    ["/folders", t("مجلدات البرامج", "Folders"), BookOpen],
    ["/upload", t("رفع مستند", "Upload"), FileUp],
    ["/ocr-review", t("المراجعة", "Review"), CheckSquare],
    ["/chat", t("فِكر", "Fikr"), Sparkles],
    ["/quality", t("ضمان الجودة", "Quality"), ShieldCheck],
    ["/courses", t("ملفات المساقات", "Courses"), GraduationCap],
    ["/committees", t("اللجان والقرارات", "Committees"), Users],
    ["/tasks", t("المهام والتقويم", "Planner"), CalendarDays],
    ["/reports", t("التقارير والمقارنة", "Reports"), ChartNoAxesCombined],
    ["/activity", t("الإشعارات والنشاط", "Activity"), Bell],
    ["/guide", t("دليل الاستخدام", "User guide"), BookOpen],
    ...(isAdmin
      ? [["/admin", t("الإدارة", "Administration"), Workflow] as const]
      : []),
  ] as const;

  const main = ["/dashboard", "/upload", "/ocr-review", "/chat"];
  const links = (extra: boolean) =>
    nav
      .filter(([href]) => main.includes(href) !== extra)
      .map(([href, label, Icon]) => (
        <Link
          key={href}
          href={href === "/chat" ? chatLink : href}
          onClick={() => setOpen(false)}
          aria-current={pathname === href ? "page" : undefined}
          className={
            "flex shrink-0 items-center gap-2 rounded-xl px-3 py-2 text-sm font-bold " +
            (pathname === href
              ? "bg-blue-600 text-white"
              : "hover:bg-blue-500/10")
          }
        >
          <Icon size={17} className={extra ? "" : "hidden xl:block"} />
          {label}
        </Link>
      ));
  return (
    <Context.Provider value={{ lang, t, me, isAdmin }}>
      <div
        dir={lang === "ar" ? "rtl" : "ltr"}
        className="flex h-dvh flex-col bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100"
      >
        <header className="relative z-40 flex shrink-0 flex-wrap items-center gap-1 border-b border-slate-200 bg-white px-3 py-2 sm:px-6 lg:gap-3 dark:border-slate-800 dark:bg-slate-900 print:hidden">
          <Link href="/dashboard" className="flex items-center gap-2 pe-3">
            <Image
              src="/uj-logo.png.jfif"
              width={40}
              height={40}
              alt="UJ"
              className="rounded-xl bg-white"
            />
            <span className="text-sm font-black">
              KASIT ARCHIVE
              <small className="block text-blue-600 dark:text-blue-300">
                {t("الجامعة الأردنية", "University of Jordan")}
              </small>
            </span>
          </Link>
          <nav className="order-last flex w-full overflow-x-auto lg:order-none lg:w-auto">
            {links(false)}
          </nav>
          <div className="relative max-lg:ms-auto">
            <button
              aria-expanded={open}
              onClick={() => setOpen(!open)}
              className="flex items-center gap-2 rounded-xl p-2 text-sm font-bold hover:bg-blue-500/10"
            >
              <Menu size={19} />
              <span className="hidden sm:inline">{t("المزيد", "More")}</span>
            </button>
            {open && (
              <>
                <button
                  aria-label={t("إغلاق", "Close")}
                  className="fixed inset-0 z-10"
                  onClick={() => setOpen(false)}
                />
                <nav
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setOpen(false);
                  }}
                  className="absolute end-0 top-full z-20 mt-2 max-h-[70vh] w-56 overflow-auto rounded-2xl border border-slate-200 bg-white p-2 shadow-xl max-sm:fixed max-sm:end-2 max-sm:top-12 dark:border-slate-700 dark:bg-slate-900"
                >
                  {links(true)}
                </nav>
              </>
            )}
          </div>
          <div className="flex items-center gap-1 text-xs font-bold lg:ms-auto [&>*]:rounded-lg [&>*]:p-2 [&>*:hover]:bg-blue-500/10">
            <span className="hidden max-w-44 truncate text-slate-500 xl:block">
              {me?.user.email}
            </span>
            <button
              aria-label={t("المظهر", "Theme")}
              onClick={() => setTheme(dark ? "light" : "dark")}
            >
              {dark ? <Sun size={17} /> : <Moon size={17} />}
            </button>
            <button
              className="flex items-center gap-1"
              onClick={() => setLang(lang === "ar" ? "en" : "ar")}
            >
              <Languages size={16} className="hidden sm:block" />
              {t("EN", "عربي")}
            </button>
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- Auth0 needs full navigation */}
            <a
              href="/auth/logout"
              aria-label={t("خروج", "Log out")}
              className="text-red-500"
            >
              <LogOut size={18} />
            </a>
          </div>
        </header>
        <main
          className={chat ? "min-h-0 flex-1" : "min-h-0 flex-1 overflow-auto"}
        >
          {chat ? (
            children
          ) : (
            <div
              className={
                "mx-auto w-full p-3 pb-14 sm:p-6 " +
                (["/dashboard", "/ocr-review"].includes(pathname)
                  ? "max-w-[1580px]"
                  : "max-w-7xl")
              }
            >
              {children}
            </div>
          )}
        </main>
      </div>
    </Context.Provider>
  );
}
