'use client';

import { useEffect, useRef, useState } from 'react';
import { useApp } from './AppShell';
import UploadForm from './UploadForm';
import { api, StatusBadge, type DocumentStatus } from './ui';

export type Attachment = { id: string; name: string; destination: string };

export function ArchiveDialog({ file, close, done }: {
  file?: File;
  close: () => void;
  done: (attachment: Attachment) => void;
}) {
  const { t } = useApp();
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);

  return (
    <dialog ref={dialog} aria-labelledby="archive-title" onCancel={e => {
      e.preventDefault();
      if (!busy) close();
    }} className="m-auto max-h-[90dvh] w-[min(32rem,94vw)] overflow-auto rounded-3xl bg-white p-6 text-inherit shadow-2xl backdrop:bg-slate-950/40 backdrop:backdrop-blur-sm dark:bg-slate-900">
      <div className="flex items-center justify-between">
        <h2 id="archive-title" className="text-xl font-black">{t('أرشفة مستند', 'Archive a document')}</h2>
        <button disabled={busy} onClick={close} aria-label={t('إغلاق', 'Close')} className="size-9 rounded-full bg-slate-100 text-xl dark:bg-slate-800">×</button>
      </div>
      <p className="mb-5 mt-2 text-sm leading-6 text-slate-500 dark:text-slate-300">
        {t('اختر من سيطّلع على الملف. يصبح النص قابلًا للبحث بعد مراجعته واعتماده وفهرسته.', 'Select who can access this file. Search becomes available after review, approval and indexing.')}
      </p>
      <UploadForm initialFile={file} onBusy={setBusy} onUploaded={(id, name, destination) => done({ id, name, destination })} />
    </dialog>
  );
}

export function AttachmentCard({ item, ask, disabled }: {
  item: Attachment;
  ask: () => void;
  disabled: boolean;
}) {
  const { t, lang } = useApp();
  const [canReview, setCanReview] = useState(false);
  const [published, setPublished] = useState(false);
  const [status, setStatus] = useState<DocumentStatus>('uploaded');
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let stopped = false;
    let pending = false;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      if (pending || stopped) return;
      pending = true;
      clearTimeout(timer);
      try {
        const { document } = await api<{ document: { status: DocumentStatus; canReview: boolean; published:boolean; indexDelayed?:boolean } }>('/api/documents/' + item.id);
        if (stopped) return;
        setCanReview(document.canReview);
        setPublished(document.published);
        setStatus(document.status);
        setError(false);
        if (!document.indexDelayed && document.status !== 'indexed' && document.status !== 'failed') {
          timer = setTimeout(refresh, document.status === 'pending_review' ? 20000 : 4000);
        }
      } catch {
        if (!stopped) setError(true);
      } finally {
        pending = false;
      }
    }
    refresh();
    window.addEventListener('focus', refresh);
    return () => {
      stopped = true;
      clearTimeout(timer);
      window.removeEventListener('focus', refresh);
    };
  }, [item.id, attempt]);

  return (
    <article className="rounded-2xl border border-blue-200 bg-white p-4 text-sm shadow-sm dark:border-slate-700 dark:bg-slate-900">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <bdi className="break-all font-bold">{item.name}</bdi>
        <span aria-live="polite">{!error && <StatusBadge status={status} lang={lang} />}</span>
      </div>
      <p className="my-2 text-xs text-slate-500 dark:text-slate-300">{item.destination}</p>
      <div className="flex flex-wrap gap-4 font-bold text-blue-600 dark:text-blue-300">
        <a target="_blank" rel="noopener" href={`/document?docId=${item.id}`}>{status === 'failed' ? t('عرض الخطأ وإعادة المحاولة', 'Inspect and retry') : t('فتح المستند', 'Open document')} ↗</a>
        {error ? <button onClick={() => setAttempt(a => a + 1)}>{t('تعذّر تحديث الحالة، أعد المحاولة', 'Status unavailable. Retry')}</button>
          : canReview && status === 'pending_review' ? <a target="_blank" rel="noopener" href={`/ocr-review?docId=${item.id}`}>{t('مراجعة النص واعتماده', 'Review and approve')} ↗</a>
          : published && <button disabled={disabled} onClick={ask}>{t('اسأل عن الملف', 'Ask about this file')}</button>}
      </div>
    </article>
  );
}
