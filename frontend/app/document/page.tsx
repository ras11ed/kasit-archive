'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';

import AppShell, { useApp } from '@/components/AppShell';
import OriginalPreview from '@/components/OriginalPreview';
import ArchiveControls, { type ArchiveDetails } from '@/components/ArchiveControls';
import RichContent, { unitLabel, type ContentUnit } from '@/components/RichContent';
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

export interface DocumentDetails extends ArchiveDetails {
  canReview: boolean;
  fileName: string;
  fileType: string;
  fileSize: number;
  status: DocumentStatus;
  processingError: string | null;
  createdAt: string;
  reviewedAt: string | null;
  uploadedBy: string;
  reviewedBy: string | null;
}

// The approved text, as reviewers corrected it and as the assistant searches it.
function ApprovedText({ id }: { id: string }) {
  const { t } = useApp();
  const [units, setUnits] = useState<ContentUnit[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api<{ units: ContentUnit[] }>(`/api/documents/${id}/review`)
      .then(({ units }) => setUnits(units))
      .catch((e) => setError(e.message));
  }, [id]);

  return (
    <Card title={t('النص المعتمد', 'Approved text')}>
      {error && <Notice>{error}</Notice>}
      {!units && !error && <p className="text-sm text-slate-500">{t('جاري التحميل…', 'Loading…')}</p>}
      <div className="divide-y divide-slate-200 dark:divide-slate-800">
        {units?.map((unit) => (
          <article key={unit.unitId} className="py-5 first:pt-0 last:pb-0">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs font-bold">
              {units.length > 1 && <h3 className="text-slate-500">{unitLabel(unit, t)}</h3>}
              {unit.reference.kind === 'pdf_page' && unit.reference.pageNumber && (
                <a href={`/api/documents/${id}/file#page=${unit.reference.pageNumber}&view=Fit`}
                  target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline dark:text-blue-400">
                  {t('افتح الصفحة الأصلية', 'Open original page')} ↗
                </a>
              )}
            </div>
            {unit.reference.kind === 'pdf_page' && unit.content.trim().length < 100 && (
              <p className="mb-3 rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">
                {t('النص المستخرج قصير. افتح الصفحة الأصلية للتحقق من الصور والكتابة اليدوية.', 'Little text was extracted. Check the original page for images and handwriting.')}
              </p>
            )}
            <RichContent content={unit.content} format={unit.contentFormat} />
          </article>
        ))}
      </div>
    </Card>
  );
}

function DocumentView({ id, onLoaded }: { id: string; onLoaded: (doc: DocumentDetails) => void }) {
  const { t, lang } = useApp();
  const [doc, setDoc] = useState<DocumentDetails | null>(null);
  const [error, setError] = useState('');
  const [retrying, setRetrying] = useState(false);
  const [pollKey, setPollKey] = useState(0);

  const load = useCallback(
    (signal: AbortSignal) =>
      api<{ document: DocumentDetails }>(`/api/documents/${id}`, { signal })
        .then(({ document }) => {
          if (signal.aborted) return null;
          setError('');
          setDoc(document);
          onLoaded(document);
          return document;
        })
        .catch((e) => {
          if (!signal.aborted) setError(e.message);
          return null;
        }),
    [id, onLoaded]
  );

  // Poll while the AI service is working on it.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController();
    const tick = () => load(controller.signal).then((d) => !controller.signal.aborted && d && BUSY_STATUSES.includes(d.status) && (timer = setTimeout(tick, 3000)));
    tick();
    return () => { controller.abort(); clearTimeout(timer); };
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

          {doc.canReview && doc.status === 'pending_review' && (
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

          {doc.published && (
            <Notice tone="info">
              {t('المستند مؤرشف — اسأل «فِكر» عن محتواه.', 'Archived — ask Fikr about its content.')}
            </Notice>
          )}

          <ArchiveControls doc={doc} />
          {error && <Notice>{error}</Notice>}
        </div>

        <div className="min-w-0 space-y-6">
          {doc.status === 'indexed' && <ApprovedText id={doc.id} />}
          <Card title={t('المستند الأصلي', 'Original document')}>
            <OriginalPreview id={doc.id} fileType={doc.fileType} fileName={doc.fileName} />
          </Card>
        </div>
      </div>
    </div>
  );
}

function DocumentPage() {
  const id = useSearchParams().get('docId') ?? '';
  const [assistant, setAssistant] = useState<{ id: string; name: string } | null>(null);
  const onLoaded = useCallback(
    (doc: DocumentDetails) => setAssistant(doc.published ? { id: doc.id, name: doc.fileName } : null),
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
