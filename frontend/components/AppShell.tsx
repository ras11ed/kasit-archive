"use client";
import FikrMark from "./FikrMark";
import {
  CheckSquare,
  Files,
  FileUp,
  LogOut,
  Moon,
  ShieldCheck,
  Sun,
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

  const nav = [
    ["/dashboard", t("المستندات", "Documents"), Files],
    ["/upload", t("رفع مستند", "Upload"), FileUp],
    ["/ocr-review", t("المراجعة", "Review"), CheckSquare],
    ...(isAdmin
      ? [["/admin", t("الإدارة", "Admin"), ShieldCheck] as const]
      : []),
  ] as const;
  const profile = me?.user.name || me?.user.email || "";
  return (
    <Context.Provider value={{ lang, t, me, isAdmin }}>
      <div
        dir={lang === "ar" ? "rtl" : "ltr"}
        className="campus flex h-dvh flex-col text-slate-900 dark:bg-slate-950 dark:text-slate-100"
      >
        <header className="shrink-0 border-b border-slate-200/80 bg-white dark:border-slate-800 dark:bg-slate-900 print:hidden">
          <div className="mx-auto flex max-w-[1640px] flex-wrap items-center gap-x-3 px-3 sm:px-6 lg:gap-x-6 lg:px-8">
            <Link
              href="/dashboard"
              className="flex items-center gap-2 py-3 lg:py-4"
            >
              <Image
                unoptimized
                src="/uj-logo.png.jfif"
                width={46}
                height={46}
                alt={t("الجامعة الأردنية", "University of Jordan")}
                className="size-9 rounded-lg bg-white object-contain sm:size-11"
              />
              <span className="leading-tight max-[365px]:sr-only">
                <strong className="block text-[13px] font-black tracking-tight text-slate-950 sm:text-base dark:text-white">
                  KASIT ARCHIVE
                </strong>
                <span className="mt-1 block text-[11px] font-bold text-slate-500 dark:text-slate-300">
                  {t("الجامعة الأردنية", "University of Jordan")}
                </span>
              </span>
            </Link>
            <nav
              aria-label={t("التنقل الرئيسي", "Main navigation")}
              className="order-last flex w-full items-center justify-between py-1 gap-1 border-t border-slate-100 lg:order-none lg:w-auto lg:gap-3 lg:self-center lg:border-0 dark:border-slate-800"
            >
              {nav.map(([href, label, Icon]) => {
                const current =
                  href === pathname ||
                  (href === "/dashboard" &&
                    ["/document", "/trash"].includes(pathname));
                return (
                  <Link
                    key={href}
                    href={href}
                    aria-current={current ? "page" : undefined}
                    className={
                      "flex items-center justify-center gap-1.5 rounded-xl px-1 py-2.5 text-[12px] font-bold transition-colors sm:px-3 sm:text-sm " +
                      (current
                        ? "bg-blue-600 text-white shadow-sm"
                        : "text-slate-600 hover:bg-blue-50 hover:text-blue-700 dark:text-slate-300 dark:hover:bg-slate-800")
                    }
                  >
                    <Icon size={17} className="hidden sm:block" />
                    {label}
                  </Link>
                );
              })}
            </nav>
            <div className="ms-auto flex items-center gap-1 text-xs font-bold sm:gap-2">
              <Link
                href={chatLink}
                aria-current={chat ? "page" : undefined}
                title={
                  assistantDocument?.name ??
                  t("مساعد الأرشيف", "Archive assistant")
                }
                className="me-1 inline-flex items-center gap-2 rounded-full bg-linear-to-r from-blue-800 to-blue-600 shadow-md shadow-blue-500/15 px-3 py-2 text-sm font-extrabold text-white transition hover:brightness-110 sm:px-4 sm:py-2 dark:ring-1 dark:ring-blue-400"
              >
                <span className="grid size-6 place-items-center rounded-full bg-white [&_svg]:size-5"><FikrMark small /></span>
                {t("فِكر", "Fikr")}
              </Link>
              <button
                className="campus-tool"
                onClick={() => setLang(lang === "ar" ? "en" : "ar")}
                aria-label={t("English", "العربية")}
              >
                {t("EN", "عربي")}
              </button>
              <button
                className="campus-tool"
                aria-label={t("تغيير المظهر", "Change theme")}
                onClick={() => setTheme(dark ? "light" : "dark")}
              >
                {dark ? <Sun size={17} /> : <Moon size={17} />}
              </button>
              {profile && (
                <span
                  title={me?.user.email}
                  className="ms-1 hidden max-w-40 truncate border-s border-slate-200 ps-4 text-slate-600 xl:block dark:text-slate-300"
                >
                  <bdi>{profile}</bdi>
                </span>
              )}
              { }
              <a
                className="campus-tool text-red-700 dark:text-red-300"
                href="/auth/logout"
                title={t("خروج", "Sign out")}
                aria-label={t("خروج", "Sign out")}
              >
                <LogOut size={17} />
              </a>
            </div>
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
                "mx-auto w-full px-2 py-3 pb-12 sm:px-6 sm:py-8 lg:px-8 " +
                (["/dashboard", "/ocr-review"].includes(pathname)
                  ? "max-w-[1640px]"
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
