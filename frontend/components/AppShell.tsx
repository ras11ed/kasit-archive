'use client';

import { createContext, useCallback, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

import KasitArchiveAssistant from './KasitArchiveAssistant';
import { api } from './ui';

export interface Me {
  user: { id: string; name: string; email: string; globalRole: 'system_admin' | 'user' };
  programs: { id: string; name: string; role: 'department_head' | 'authorized_doctor' }[];
}

interface AppContext {
  lang: 'ar' | 'en';
  t: (ar: string, en: string) => string;
  me: Me | null;
  isAdmin: boolean;
}

// Preferences saved in localStorage, shared by every component that reads them.
const listeners = new Set<() => void>();
function usePreference<T extends string>(key: string, fallback: T): [T, (value: T) => void] {
  const value = useSyncExternalStore(
    (onChange) => {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    () => (localStorage.getItem(key) as T | null) ?? fallback,
    () => fallback
  );
  const set = (next: T) => {
    localStorage.setItem(key, next);
    listeners.forEach((notify) => notify());
  };
  return [value, set];
}

const Context = createContext<AppContext>({ lang: 'ar', t: (ar) => ar, me: null, isAdmin: false });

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
  const [lang, setLang] = usePreference<'ar' | 'en'>('lang', 'ar');
  const [theme, setTheme] = usePreference<'light' | 'dark'>('theme', 'light');
  const dark = theme === 'dark';
  const [me, setMe] = useState<Me | null>(null);

  useEffect(() => {
    api<Me>('/api/me').then(setMe).catch(() => setMe(null));
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  }, [dark, lang]);

  const t = useCallback((ar: string, en: string) => (lang === 'ar' ? ar : en), [lang]);
  const isAdmin = me?.user.globalRole === 'system_admin';

  const nav = [
    { href: '/dashboard', label: t('المستندات', 'Documents') },
    { href: '/upload', label: t('رفع مستند', 'Upload') },
    { href: '/ocr-review', label: t('المراجعة', 'Review') },
    ...(isAdmin ? [{ href: '/admin', label: t('الإدارة', 'Admin') }] : []),
  ];

  const toggle = (key: 'lang' | 'theme') =>
    key === 'lang' ? setLang(lang === 'ar' ? 'en' : 'ar') : setTheme(dark ? 'light' : 'dark');

  return (
    <Context.Provider value={{ lang, t, me, isAdmin }}>
      <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
        <header className="border-b border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-6 gap-y-3 px-6 py-3">
            <Link href="/dashboard" className="flex items-center gap-3">
              <img src="/uj-logo.png.jfif" alt="UJ" className="h-9 w-9 rounded-lg border border-slate-300 bg-white object-contain p-0.5" />
              <span className="leading-tight">
                <span className="block text-sm font-extrabold tracking-tight">KASIT ARCHIVE</span>
                <span className="text-[11px] font-bold text-blue-600">{t('الجامعة الأردنية', 'The University of Jordan')}</span>
              </span>
            </Link>

            <nav className="flex flex-1 flex-wrap gap-1">
              {nav.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`rounded-lg px-3 py-1.5 text-sm font-bold ${
                    pathname === item.href
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                  }`}
                >
                  {item.label}
                </Link>
              ))}
            </nav>

            <div className="flex items-center gap-2 text-xs font-bold">
              {me && <span className="text-slate-500 dark:text-slate-400">{me.user.name}</span>}
              <button onClick={() => toggle('theme')} className="rounded-lg border border-slate-300 px-2.5 py-1.5 dark:border-slate-700">
                {dark ? t('فاتح', 'Light') : t('داكن', 'Dark')}
              </button>
              <button onClick={() => toggle('lang')} className="rounded-lg border border-slate-300 px-2.5 py-1.5 dark:border-slate-700">
                {lang === 'ar' ? 'English' : 'العربية'}
              </button>
              <a href="/auth/logout" className="rounded-lg bg-red-600 px-2.5 py-1.5 text-white">
                {t('خروج', 'Log out')}
              </a>
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 px-6 py-8">{children}</main>

        <KasitArchiveAssistant document={assistantDocument ?? null} />
      </div>
    </Context.Provider>
  );
}
