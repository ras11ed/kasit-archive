'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';

import AppShell, { useApp } from '@/components/AppShell';
import OriginalPreview from '@/components/OriginalPreview';
import {
  api,
  BUSY_STATUSES,
  buttonClass,
  Card,
  formatBytes,
  formatDate,
  Notice,
  StatusBadge,
  type DocumentStatus,
} from '@/components/ui';

export interface DocumentDetails {
  id: string;
  fileName: string;
  fileType: string;
  fileSize: number;
  status: DocumentStatus;
  processingError: string | null;
  createdAt: string;
  reviewedAt: string | null;
  uploadedBy: string;
  reviewedBy: string | null;
  programs: { id: string; name: string }[];
}

function DocumentView({ id, onLoaded }: { id: string; onLoaded: (doc: DocumentDetails) => void }) {
  const { t, lang } = useApp();
  const [doc, setDoc] = useState<DocumentDetails | null>(null);
  const [error, setError] = useState('');
  const [retrying, setRetrying] = useState(false);
  const [pollKey, setPollKey] = useState(0);

  const load = useCallback(
    () =>
      api<{ document: DocumentDetails }>(`/api/documents/${id}`)
        .then(({ document }) => {
          setDoc(document);
          onLoaded(document);
          return document;
        })
        .catch((e) => {
          setError(e.message);
          return null;
        }),
    [id, onLoaded]
  );

  // Poll while the AI service is working on it.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => load().then((d) => d && BUSY_STATUSES.includes(d.status) && (timer = setTimeout(tick, 3000)));
    tick();
    return () => clearTimeout(timer);
  }, [load, pollKey]);

  const retry = async () => {
    setRetrying(true);
    try {
      await api(`/api/documents/${id}/process`, { method: 'POST' });
      setPollKey((k) => k + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRetrying(false);
    }
  };

  if (error && !doc) return <Notice>{error}</Notice>;
  if (!doc) return <p className="text-sm text-slate-500">{t('جاري التحميل…', 'Loading…')}</p>;

  const rows: [string, React.ReactNode][] = [
    [t('الحالة', 'Status'), <StatusBadge key="s" status={doc.status} lang={lang} />],
    [t('البرنامج', 'Program'), doc.programs.map((p) => p.name).join('، ')],
    [t('الحجم', 'Size'), formatBytes(doc.fileSize)],
    [t('رفعه', 'Uploaded by'), `${doc.uploadedBy} · ${formatDate(doc.createdAt, lang)}`],
    [t('اعتمده', 'Approved by'), doc.reviewedBy ? `${doc.reviewedBy} · ${formatDate(doc.reviewedAt, lang)}` : '—'],
  ];

  return (
    <div className="space-y-6">
      <div>
        <Link href="/dashboard" className="text-xs font-bold text-blue-600">
          {t('→ المستندات', '← Documents')}
        </Link>
        <h1 className="mt-1 break-all text-2xl font-black">{doc.fileName}</h1>
      </div>

      <div className="grid gap-6 lg:grid-cols-[340px_1fr]">
        <div className="space-y-4">
          <Card title={t('التفاصيل', 'Details')}>
            <dl className="space-y-3 text-sm">
              {rows.map(([label, value]) => (
                <div key={label}>
                  <dt className="text-xs font-bold text-slate-500">{label}</dt>
                  <dd className="font-semibold">{value}</dd>
                </div>
              ))}
            </dl>
          </Card>

          {BUSY_STATUSES.includes(doc.status) && (
            <Notice tone="info">
              {doc.status === 'indexing'
                ? t('جاري فهرسة النص المعتمد للبحث…', 'Indexing the approved text for search…')
                : t('جاري استخراج النص من المستند…', 'Extracting text from the document…')}
            </Notice>
          )}

          {doc.status === 'pending_review' && (
            <Link href={`/ocr-review?docId=${doc.id}`} className={`${buttonClass} w-full`}>
              {t('مراجعة النص المستخرج واعتماده', 'Review and approve extracted text')}
            </Link>
          )}

          {doc.status === 'failed' && (
            <div className="space-y-3">
              <Notice>{doc.processingError || t('فشلت المعالجة.', 'Processing failed.')}</Notice>
              <button onClick={retry} disabled={retrying} className={`${buttonClass} w-full`}>
                {retrying ? t('جاري إعادة المحاولة…', 'Retrying…') : t('إعادة المعالجة', 'Retry processing')}
              </button>
            </div>
          )}

          {doc.status === 'indexed' && (
            <Notice tone="info">
              {t('المستند مؤرشف — اسأل «فِكر» عن محتواه.', 'Archived — ask Fikr about its content.')}
            </Notice>
          )}

          {error && <Notice>{error}</Notice>}
        </div>

        <Card title={t('المستند الأصلي', 'Original document')}>
          <OriginalPreview id={doc.id} fileType={doc.fileType} fileName={doc.fileName} />
        </Card>
      </div>
    </div>
  );
}

function DocumentPage() {
  const id = useSearchParams().get('docId') ?? '';
  const [assistant, setAssistant] = useState<{ id: string; name: string } | null>(null);
  const onLoaded = useCallback(
    (doc: DocumentDetails) => setAssistant(doc.status === 'indexed' ? { id: doc.id, name: doc.fileName } : null),
    []
  );

  return (
    <AppShell assistantDocument={assistant}>
      <DocumentView key={id} id={id} onLoaded={onLoaded} />
    </AppShell>
  );
}

export default function Page() {
  return (
    <Suspense>
      <DocumentPage />
    </Suspense>
  );
}
