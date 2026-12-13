'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';

import AppShell, { useApp } from '@/components/AppShell';
import OriginalPreview from '@/components/OriginalPreview';
import { api, buttonClass, Card, formatDate, Notice } from '@/components/ui';

interface PendingDocument {
  id: string;
  fileName: string;
  fileType: string;
  programName: string;
  createdAt: string;
}

interface ReviewUnit {
  unitId: string;
  reference: { kind: string; pageNumber?: number; sheetName?: string; partKind?: string; tableName?: string };
  contentFormat: 'plain_text' | 'markdown' | 'html' | 'structured_cells';
  score: number | null;
  reasons: string[];
  editable: boolean;
  content: string;
}

function unitLabel(unit: ReviewUnit, t: (ar: string, en: string) => string) {
  const r = unit.reference;
  switch (r.kind) {
    case 'pdf_page':
    case 'image':
      return t(`صفحة ${r.pageNumber}`, `Page ${r.pageNumber}`);
    case 'worksheet':
      return t(`ورقة: ${r.sheetName}`, `Sheet: ${r.sheetName}`);
    case 'csv_table':
      return t('جدول CSV', 'CSV table');
    case 'document_body':
      return t('نص المستند', 'Document body');
    case 'document_part':
      return r.partKind === 'header' ? t('ترويسة', 'Header') : t('تذييل', 'Footer');
    case 'embedded_image':
      return t('صورة مضمّنة', 'Embedded image');
    default:
      return unit.unitId;
  }
}

function ReviewEditor({ doc }: { doc: PendingDocument }) {
  const { t } = useApp();
  const router = useRouter();
  const [units, setUnits] = useState<ReviewUnit[] | null>(null);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    api<{ units: ReviewUnit[] }>(`/api/documents/${doc.id}/review`)
      .then(({ units }) => setUnits(units))
      .catch((e) => setError(e.message));
  }, [doc.id]);

  const approve = async () => {
    if (!units) return;
    setSubmitting(true);
    setError('');
    try {
      await api(`/api/documents/${doc.id}/review`, {
        method: 'POST',
        json: {
          units: units.filter((u) => u.editable).map((u) => ({ unitId: u.unitId, content: edits[u.unitId] ?? u.content })),
        },
      });
      router.push(`/document?docId=${doc.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSubmitting(false);
    }
  };

  return (
    <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="break-all text-xl font-black">{doc.fileName}</h1>
        <button onClick={approve} disabled={!units || submitting} className={buttonClass}>
          {submitting ? t('جاري الاعتماد…', 'Approving…') : t('اعتماد وأرشفة', 'Approve and archive')}
        </button>
      </div>
      <p className="text-sm text-slate-500">
        {t(
          'قارن النص المستخرج بالأصل وصحّح الأخطاء، ثم اعتمده. يُسجَّل الاعتماد باسمك ويُفهرس النص للبحث.',
          'Compare the extracted text with the original and correct it, then approve. Approval is recorded under your name and the text is indexed for search.'
        )}
      </p>

      {error && <Notice>{error}</Notice>}

      <div className="grid gap-4 xl:grid-cols-2">
        <Card title={t('المستند الأصلي', 'Original')} className="xl:sticky xl:top-4 xl:self-start">
          <OriginalPreview id={doc.id} fileType={doc.fileType} fileName={doc.fileName} />
        </Card>

        <div className="space-y-4">
          {units === null && !error && <p className="text-sm text-slate-500">{t('جاري التحميل…', 'Loading…')}</p>}
          {units?.map((unit) => (
            <Card
              key={unit.unitId}
              title={unitLabel(unit, t)}
              actions={
                unit.score !== null && (
                  <span className="text-xs font-bold text-slate-500">
                    {t('الثقة', 'Confidence')}: {Math.round(unit.score * 100)}%
                  </span>
                )
              }
            >
              <textarea
                dir="auto"
                value={edits[unit.unitId] ?? unit.content}
                readOnly={!unit.editable}
                onChange={(e) => setEdits((prev) => ({ ...prev, [unit.unitId]: e.target.value }))}
                spellCheck={false}
                className={`h-80 w-full resize-y rounded-lg border border-slate-300 bg-transparent p-3 text-sm leading-relaxed outline-none focus:border-blue-600 dark:border-slate-700 ${
                  unit.contentFormat === 'structured_cells' || unit.contentFormat === 'html' ? 'font-mono text-xs' : ''
                } ${unit.editable ? '' : 'opacity-70'}`}
              />
              {!unit.editable && (
                <p className="mt-1 text-xs text-slate-500">{t('اعتُمد تلقائياً — لا يحتاج مراجعة.', 'Accepted automatically — no review needed.')}</p>
              )}
            </Card>
          ))}
        </div>
      </div>
    </div>
  );
}

function Review({ docId }: { docId: string | null }) {
  const { t, lang } = useApp();
  const router = useRouter();
  const [pending, setPending] = useState<PendingDocument[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api<{ documents: PendingDocument[] }>('/api/documents?status=pending_review')
      .then(({ documents }) => {
        setPending(documents);
        if (!docId && documents[0]) router.replace(`/ocr-review?docId=${documents[0].id}`);
      })
      .catch((e) => setError(e.message));
  }, [docId, router]);

  const selected = pending?.find((d) => d.id === docId);

  return (
    <div className="grid gap-6 lg:grid-cols-[260px_1fr]">
      <aside className="space-y-2">
        <h2 className="text-sm font-extrabold text-slate-500">{t('بانتظار المراجعة', 'Awaiting review')}</h2>
        {pending === null && <p className="text-sm text-slate-500">{t('جاري التحميل…', 'Loading…')}</p>}
        {pending?.length === 0 && <p className="text-sm text-slate-500">{t('لا توجد مستندات بانتظار المراجعة.', 'Nothing awaiting review.')}</p>}
        {pending?.map((d) => (
          <Link
            key={d.id}
            href={`/ocr-review?docId=${d.id}`}
            className={`block rounded-xl border p-3 text-sm ${
              d.id === docId
                ? 'border-blue-600 bg-blue-50 dark:bg-blue-950'
                : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900'
            }`}
          >
            <div className="truncate font-bold">{d.fileName}</div>
            <div className="truncate text-xs text-slate-500">
              {d.programName} · {formatDate(d.createdAt, lang)}
            </div>
          </Link>
        ))}
      </aside>

      <div className="min-w-0">
        {error && <Notice>{error}</Notice>}
        {selected && <ReviewEditor key={selected.id} doc={selected} />}
        {docId && pending && !selected && (
          <Notice tone="info">
            {t('هذا المستند ليس بانتظار المراجعة.', 'This document is not awaiting review.')}{' '}
            <Link href={`/document?docId=${docId}`} className="underline">
              {t('عرض المستند', 'View document')}
            </Link>
          </Notice>
        )}
      </div>
    </div>
  );
}

function ReviewPage() {
  return (
    <AppShell>
      <Review docId={useSearchParams().get('docId')} />
    </AppShell>
  );
}

export default function Page() {
  return (
    <Suspense>
      <ReviewPage />
    </Suspense>
  );
}
