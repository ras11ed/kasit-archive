'use client';

import type { ReactNode } from 'react';

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

// Coalesce concurrent plain GETs only. Never retain responses across requests.
const pending = new Map<string, Promise<unknown>>();

export function api<T>(url: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  if (init || typeof window === 'undefined') return request<T>(url, init);
  const current = pending.get(url);
  if (current) return current as Promise<T>;
  const result = request<T>(url).finally(() => pending.delete(url));
  pending.set(url, result);
  return result;
}

/** JSON fetch for this app's API; throws ApiError with the server's message. */
async function request<T>(url: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, ...rest } = init;
  const response = await fetch(url, {
    ...rest,
    headers: json !== undefined ? { 'content-type': 'application/json', ...rest.headers } : rest.headers,
    body: json !== undefined ? JSON.stringify(json) : rest.body,
    cache: 'no-store',
  });
  const data = await response.json().catch(() => ({}));

  if (response.status === 403 && data.accountBlocked && location.pathname !== '/') {
    window.location.replace(new URL('/', location.origin));
  }
  if (response.status === 401) {
    // Auth0 starts a full-page redirect outside Next.js client routing.
    const login = new URL('/auth/login', location.origin);
    login.searchParams.set('returnTo', location.pathname + location.search);
    window.location.replace(login);
  }
  if (!response.ok) throw new ApiError(data?.error || `Request failed (${response.status})`, response.status);

  return data as T;
}

export type DocumentStatus = 'uploaded' | 'processing' | 'pending_review' | 'indexing' | 'indexed' | 'failed';

export const STATUS: Record<DocumentStatus, { ar: string; en: string; tone: string }> = {
  uploaded: { ar: 'مرفوع', en: 'Uploaded', tone: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300' },
  processing: { ar: 'قيد الاستخراج', en: 'Extracting', tone: 'bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300' },
  pending_review: { ar: 'بانتظار المراجعة', en: 'Awaiting review', tone: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300' },
  indexing: { ar: 'قيد الفهرسة', en: 'Indexing', tone: 'bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300' },
  indexed: { ar: 'مؤرشف', en: 'Indexed', tone: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300' },
  failed: { ar: 'فشل', en: 'Failed', tone: 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300' },
};

export const BUSY_STATUSES: DocumentStatus[] = ['uploaded', 'processing', 'indexing'];

export function StatusBadge({ status, lang }: { status: DocumentStatus; lang: 'ar' | 'en' }) {
  const s = STATUS[status];
  return <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-bold ${s.tone}`}>{s[lang]}</span>;
}

export function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatDate(value: string | null, lang: 'ar' | 'en') {
  if (!value) return '—';
  return new Date(value).toLocaleString(lang === 'ar' ? 'ar-JO' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' });
}

export function Card({ title, actions, children, className = '' }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 ${className}`}>
      {(title || actions) && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          {title && <h2 className="text-base font-extrabold">{title}</h2>}
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

export function Notice({ tone = 'error', children }: { tone?: 'error' | 'info'; children: ReactNode }) {
  const styles =
    tone === 'error'
      ? 'border-red-300 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950 dark:text-red-300'
      : 'border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-900 dark:bg-blue-950 dark:text-blue-300';
  return <div className={`rounded-lg border px-3 py-2 text-sm font-semibold ${styles}`}>{children}</div>;
}

export const buttonClass =
  'inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 shadow-sm shadow-blue-600/15 text-sm font-bold text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50';
export const secondaryButtonClass =
  'inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 px-4 py-2 text-sm font-bold transition hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800';
export const inputClass =
  'w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-semibold outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/25 dark:border-slate-700 dark:bg-slate-950';
