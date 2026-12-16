'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';

import AppShell, { useApp } from '@/components/AppShell';
import OriginalPreview from '@/components/OriginalPreview';
import RichContent, { unitLabel, type ContentUnit } from '@/components/RichContent';
import { readingDirection } from '@/lib/render-content';
import { api, buttonClass, Card, formatDate, Notice } from '@/components/ui';

interface PendingDocument {
  id: string;
  revision: number;
  fileName: string;
  fileType: string;
  programName: string;
  createdAt: string;
}

interface ReviewUnit extends ContentUnit {
  score: number | null;
  reasons: string[];
  editable: boolean;
}

function UnitReview({
  unit,
  value,
  onChange,
}: {
  unit: ReviewUnit;
  value: string;
  onChange: (value: string) => void;
}) {
  const { t } = useApp();
  const [editing, setEditing] = useState(false);
  const edited = value !== unit.content;
  const tab = (active: boolean) =>
    `rounded-md px-2.5 py-1 text-xs font-bold ${active ? 'bg-blue-600 text-white' : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'}`;

  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          {unitLabel(unit, t)}
          {unit.editable && (unit.reasons?.length > 0 || (unit.score !== null && unit.score < 0.85)) && (
            <span className="rounded-md bg-amber-100 px-2 py-1 text-xs font-semibold text-amber-900">
              {t('راجع مع الأصل', 'Check against original')}
            </span>
          )}
          {edited && <span className="rounded-full bg-blue-100 px-2 py-0.5 text-[11px] font-bold text-blue-700 dark:bg-blue-950 dark:text-blue-300">{t('معدّل', 'Edited')}</span>}
        </span>
      }
      actions={
        <div className="flex items-center gap-3">
          {unit.score !== null && (
            <span className="text-xs font-bold text-slate-500">
              {t('الثقة', 'Confidence')}: {Math.round(unit.score * 100)}%
            </span>
          )}
          {unit.editable && (
            <div className="flex gap-1">
              <button onClick={() => setEditing(false)} className={tab(!editing)}>{t('معاينة', 'Preview')}</button>
              <button onClick={() => setEditing(true)} className={tab(editing)}>{t('تحرير', 'Edit')}</button>
            </div>
          )}
        </div>
      }
    >
      {editing ? (
        <>
          <textarea
            dir={readingDirection(value)}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            spellCheck={false}
            autoFocus
            className={`h-96 w-full resize-y rounded-lg border border-slate-300 bg-transparent p-3 text-sm leading-relaxed outline-none focus:border-blue-600 dark:border-slate-700 ${
              unit.contentFormat === 'plain_text' ? '' : 'font-mono text-xs'
            }`}
          />
          {unit.contentFormat !== 'plain_text' && (
            <p className="mt-1 text-xs text-slate-500">
              {t('صحّح النص فقط وأبقِ الوسوم (مثل <p> و<td>) كما هي — تُستخدم لعرض الجداول والفقرات.', 'Correct the text only and keep the tags (like <p> and <td>) — they lay out tables and paragraphs.')}
            </p>
          )}
          {edited && (
            <button onClick={() => onChange(unit.content)} className="mt-2 text-xs font-bold text-red-600 hover:underline">
              {t('تراجع عن التعديلات', 'Discard changes')}
            </button>
          )}
        </>
      ) : (
        <div className="max-h-[70vh] overflow-y-auto">
          <RichContent content={value} format={unit.contentFormat} />
        </div>
      )}
      {!unit.editable && (
        <p className="mt-2 text-xs text-slate-500">{t('اعتُمد تلقائياً — لا يحتاج مراجعة.', 'Accepted automatically — no review needed.')}</p>
      )}
    </Card>
  );
}

function ReviewEditor({ doc }: { doc: PendingDocument }) {
  const { t } = useApp();
  const router = useRouter();
  const [units, setUnits] = useState<ReviewUnit[] | null>(null);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [save,setSave]=useState<'saved'|'error'|'dirty'|''>('');
  useEffect(() => {
    api<{ units: ReviewUnit[]; edits?:Record<string,string> }>(`/api/documents/${doc.id}/review`)
      .then(({ units,edits }) => {setUnits(units);setEdits(edits??{});if(edits&&Object.keys(edits).length)setSave('saved')})
      .catch((e) => setError(e.message));
  }, [doc.id]);

  useEffect(()=>{
    if(save!=='dirty'||submitting)return;
    const abort=new AbortController();
    const timer=setTimeout(()=>api(`/api/documents/${doc.id}/review`,{method:'PATCH',body:JSON.stringify(edits),signal:abort.signal})
      .then(()=>{if(!abort.signal.aborted)setSave('saved')})
      .catch(()=>{if(!abort.signal.aborted)setSave('error')}),850);
    return ()=>{clearTimeout(timer);abort.abort()};
  },[doc.id,edits,save,submitting]);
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
        <span role="status" className="text-xs">{save==='saved'?t('مسودة شخصية محفوظة','Personal draft saved'):save==='dirty'?t('جارٍ الحفظ…','Saving…'):save==='error'?<button className="text-red-500" onClick={()=>setSave('dirty')}>{t('تعذر الحفظ · إعادة المحاولة','Save failed · retry')}</button>:''}</span>
        <button onClick={approve} disabled={!units || submitting} className={buttonClass}>
          {submitting ? t('جاري الاعتماد…', 'Approving…') : t('اعتماد وأرشفة', 'Approve and archive')}
        </button>
      </div>
      <p className="text-sm text-slate-500">
        {t(
          'قارن النص المستخرج بالأصل، وصحّح الأخطاء من «تحرير» (خاصة الأسماء والأرقام)، ثم اعتمده. يُحفظ ويُفهرس النص كما يظهر هنا، ويُسجَّل الاعتماد باسمك.',
          'Compare the extracted text with the original and fix mistakes under Edit — especially names and numbers — then approve. The text is saved and indexed exactly as shown here, and the approval is recorded under your name.'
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
            <UnitReview
              key={unit.unitId}
              unit={unit}
              value={edits[unit.unitId] ?? unit.content}
              onChange={(value) => {setSave('dirty');setEdits((prev) => ({ ...prev, [unit.unitId]: value }))}}
            />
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
    api<{ documents: PendingDocument[] }>('/api/documents?status=pending_review&view=review')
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
            <div className="truncate font-bold">{d.fileName} · {t('إصدار','v')} {d.revision}</div>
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
