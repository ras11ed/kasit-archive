'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';

import AppShell, { useApp } from '@/components/AppShell';
import { api, BUSY_STATUSES, Card, formatDate, Notice, StatusBadge, STATUS, type DocumentStatus } from '@/components/ui';

interface DocumentRow {
  id: string;
  fileName: string;
  status: DocumentStatus;
  programName: string;
  uploadedBy: string;
  createdAt: string;
}

function Dashboard() {
  const { t, lang, me, isAdmin } = useApp();
  const [documents, setDocuments] = useState<DocumentRow[] | null>(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<DocumentStatus | 'all'>('all');
  const [query, setQuery] = useState('');

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const load = () =>
      api<{ documents: DocumentRow[] }>('/api/documents')
        .then(({ documents }) => {
          if (stopped) return;
          setDocuments(documents);
          if (documents.some((d) => BUSY_STATUSES.includes(d.status))) timer = setTimeout(load, 4000);
        })
        .catch((e) => setError(e.message));
    load();
    return () => { stopped = true; clearTimeout(timer); };
  }, []);

  const counts = (documents ?? []).reduce<Record<string, number>>((acc, d) => ({ ...acc, [d.status]: (acc[d.status] ?? 0) + 1 }), {});
  const visible = (documents ?? []).filter(
    (d) => (filter === 'all' || d.status === filter) && d.fileName.toLowerCase().includes(query.trim().toLowerCase())
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black">{t('المستندات', 'Documents')}</h1>
          <p className="text-sm text-slate-500">
            {isAdmin
              ? t('جميع البرامج الأكاديمية', 'All academic programs')
              : me?.programs.map((p) => p.name).join('، ') || t('لم يتم إسنادك إلى أي برنامج بعد — تواصل مع مدير النظام.', 'You are not assigned to any program yet — contact the administrator.')}
          </p>
        </div>
        <Link href="/upload" className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-bold text-white hover:bg-blue-700">
          {t('رفع مستند', 'Upload document')}
        </Link>
      </div>

      {error && <Notice>{error}</Notice>}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {(['pending_review', 'processing', 'indexed', 'failed'] as const).map((status) => (
          <button
            key={status}
            onClick={() => setFilter(filter === status ? 'all' : status)}
            className={`rounded-2xl border bg-white p-4 text-start dark:bg-slate-900 ${
              filter === status ? 'border-blue-600 ring-2 ring-blue-600/20' : 'border-slate-200 dark:border-slate-800'
            }`}
          >
            <div className="text-3xl font-black">{counts[status] ?? 0}</div>
            <div className="text-xs font-bold text-slate-500">{STATUS[status][lang]}</div>
          </button>
        ))}
      </div>

      <Card
        title={filter === 'all' ? t('كل المستندات', 'All documents') : STATUS[filter][lang]}
        actions={
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('بحث باسم الملف…', 'Search by file name…')}
            className="w-56 rounded-lg border border-slate-300 bg-transparent px-3 py-1.5 text-sm dark:border-slate-700"
          />
        }
      >
        {documents === null ? (
          <p className="text-sm text-slate-500">{t('جاري التحميل…', 'Loading…')}</p>
        ) : visible.length === 0 ? (
          <p className="text-sm text-slate-500">{t('لا توجد مستندات.', 'No documents.')}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-start text-xs text-slate-500">
                <tr className="border-b border-slate-200 dark:border-slate-800">
                  <th className="py-2 text-start">{t('الملف', 'File')}</th>
                  <th className="py-2 text-start">{t('البرنامج', 'Program')}</th>
                  <th className="py-2 text-start">{t('الحالة', 'Status')}</th>
                  <th className="py-2 text-start">{t('رفعه', 'Uploaded by')}</th>
                  <th className="py-2 text-start">{t('التاريخ', 'Date')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {visible.map((d) => (
                  <tr key={d.id} className="border-b border-slate-100 last:border-0 dark:border-slate-800">
                    <td className="py-2.5 font-bold">
                      <Link href={`/document?docId=${d.id}`} className="hover:text-blue-600">
                        {d.fileName}
                      </Link>
                    </td>
                    <td className="py-2.5 text-slate-600 dark:text-slate-400">{d.programName}</td>
                    <td className="py-2.5">
                      <StatusBadge status={d.status} lang={lang} />
                    </td>
                    <td className="py-2.5 text-slate-600 dark:text-slate-400">{d.uploadedBy}</td>
                    <td className="py-2.5 text-slate-600 dark:text-slate-400">{formatDate(d.createdAt, lang)}</td>
                    <td className="py-2.5 text-end">
                      {d.status === 'pending_review' && (
                        <Link href={`/ocr-review?docId=${d.id}`} className="font-bold text-amber-700 hover:underline dark:text-amber-400">
                          {t('مراجعة', 'Review')}
                        </Link>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

export default function DashboardPage() {
  return (
    <AppShell>
      <Dashboard />
    </AppShell>
  );
}
