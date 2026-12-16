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
  PanelLeftClose,
  ShieldCheck,
  Sparkles,
  Sun,
  Users,
  Workflow,
  X,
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
  const [width, setWidth] = usePreference<"full" | "rail">("sidebar", "full");
  const slim = width === "rail";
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
  const manager =
    isAdmin || me?.programs.some((p) => p.role === "department_head");
  const role = isAdmin
    ? t("مدير النظام", "Administrator")
    : manager
      ? t("رئيس قسم", "Department head")
      : t("عضو هيئة تدريس", "Faculty");
  return (
    <Context.Provider value={{ lang, t, me, isAdmin }}>
      <div
        dir={lang === "ar" ? "rtl" : "ltr"}
        className="flex h-dvh overflow-hidden bg-[#f4f7fb] text-slate-900 dark:bg-slate-950 dark:text-slate-100"
      >
        {open && (
          <button
            className="fixed inset-0 z-40 bg-slate-950/40 lg:hidden"
            aria-label={t("إغلاق", "Close")}
            onClick={() => setOpen(false)}
          />
        )}
        <aside
          className={`fixed inset-y-0 start-0 z-50 flex w-60 shrink-0 flex-col border-e border-slate-200 bg-white lg:static dark:border-slate-800 dark:bg-slate-900 print:hidden ${!open ? "max-lg:hidden" : ""} ${slim ? "lg:w-20" : ""}`}
        >
          <div className="flex h-[76px] shrink-0 items-center gap-3 px-5">
            <Image
              width={40}
              height={40}
              src="/uj-logo.png.jfif"
              alt="UJ"
              className="size-10 rounded-xl bg-white object-contain"
            />
            <Link href="/overview" className={slim ? "lg:hidden" : ""}>
              <strong className="block text-sm font-black tracking-tight">
                KASIT ARCHIVE
              </strong>
              <span className="text-xs font-semibold text-blue-600 dark:text-blue-300">
                {t("الجامعة الأردنية", "University of Jordan")}
              </span>
            </Link>
            <button
              className="ms-auto lg:hidden"
              aria-label={t("إغلاق", "Close")}
              onClick={() => setOpen(false)}
            >
              <X size={18} />
            </button>
          </div>
          <nav className="flex-1 space-y-1 overflow-y-auto px-3 pb-3">
            {nav.map(([href, title, Icon], i) => (
              <div key={href}>
                {(i === 5 || i === 11) && (
                  <div className="my-3 border-t border-slate-100 dark:border-slate-800" />
                )}
                <Link
                  href={href === "/chat" ? chatLink : href}
                  onClick={() => setOpen(false)}
                  title={title}
                  aria-label={title}
                  aria-current={pathname === href ? "page" : undefined}
                  className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-bold transition ${slim ? "lg:justify-center" : ""} ${pathname === href ? "bg-blue-600 text-white shadow-sm" : href === "/chat" ? "bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300" : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"}`}
                >
                  <Icon size={18} />
                  <span className={slim ? "lg:hidden" : ""}>{title}</span>
                </Link>
              </div>
            ))}
          </nav>
          <div className="flex items-center gap-2 border-t border-slate-200 p-4 dark:border-slate-800">
            <div className={`min-w-0 flex-1 ${slim ? "lg:hidden" : ""}`}>
              <div className="truncate text-xs font-bold">{me?.user.name}</div>
              <div className="text-xs text-slate-500">{me && role}</div>
            </div>
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- Auth0 needs full navigation */}
            <a
              aria-label={t("خروج", "Log out")}
              title={t("خروج", "Log out")}
              href="/auth/logout"
              className="rounded-lg p-2 text-red-500 hover:bg-red-500/10"
            >
              <LogOut size={18} />
            </a>
          </div>
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-16 shrink-0 items-center gap-3 border-b border-slate-200 bg-white px-3 sm:px-6 dark:border-slate-800 dark:bg-slate-900 print:hidden">
            <button
              aria-label={t("القائمة", "Menu")}
              className="lg:hidden"
              onClick={() => setOpen(true)}
            >
              <Menu size={20} />
            </button>
            <button
              aria-label={t("تبديل القائمة", "Toggle sidebar")}
              className="hidden lg:block"
              onClick={() => setWidth(slim ? "full" : "rail")}
            >
              <PanelLeftClose size={19} />
            </button>
            <h1 className="truncate text-sm font-extrabold">
              {nav.find((n) => n[0] === pathname)?.[1] ??
                t("الأرشيف", "Archive")}
            </h1>
            <div className="ms-auto flex items-center gap-2 text-xs font-bold [&>*]:rounded-lg [&>*]:p-2 [&>*:hover]:bg-blue-500/10">
              <Link
                aria-label={t("الإشعارات", "Notifications")}
                href="/activity"
              >
                <Bell size={18} />
              </Link>
              <button
                onClick={() => setTheme(dark ? "light" : "dark")}
                aria-label={t("المظهر", "Theme")}
              >
                {dark ? <Sun size={18} /> : <Moon size={18} />}
              </button>
              <button
                className="flex items-center gap-2"
                onClick={() => setLang(lang === "ar" ? "en" : "ar")}
              >
                <Languages size={17} />
                {t("English", "العربية")}
              </button>
            </div>
          </header>
          <main
            className={chat ? "min-h-0 flex-1" : "min-h-0 flex-1 overflow-auto"}
          >
            {chat ? (
              children
            ) : (
              <div
                className={`mx-auto w-full p-3 pb-14 sm:p-6 lg:p-7 ${pathname === "/dashboard" ? "max-w-[1500px]" : "max-w-7xl"}`}
              >
                {children}
              </div>
            )}
          </main>
        </div>
      </div>
    </Context.Provider>
  );
}
