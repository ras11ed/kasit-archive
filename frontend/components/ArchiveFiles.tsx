import Link from 'next/link';
import { FileImage, FileSpreadsheet, FileText, Star, Sparkles, ClipboardCheck } from 'lucide-react';
import { useApp } from './AppShell';
import { formatBytes, StatusBadge, type DocumentStatus } from './ui';

export interface ArchiveFile {
  metadata?:Record<string,string>;
  indexDelayed?:boolean;
  revision: number;
  id: string;
  fileName: string;
  fileSize: number;
  status: DocumentStatus;
  programIds: string[];
  programName: string;
  uploadedBy: string;
  createdAt: string;
  canReview: boolean;
  isMine:boolean;
}

function FileIcon({ name }: { name: string }) {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  const sheet = ['xlsx', 'csv'].includes(ext);
  const photo = ['webp', 'jpeg', 'jpg', 'png', 'gif', 'bmp', 'tif', 'tiff'].includes(ext);
  const Icon = sheet ? FileSpreadsheet : photo ? FileImage : FileText;
  const tint = ext === 'pdf' ? 'bg-rose-500/10 text-rose-500' : sheet ? 'bg-emerald-500/10 text-emerald-600' :
    photo ? 'bg-violet-500/10 text-violet-500' : 'bg-blue-500/10 text-blue-500';
  return <span className={`grid size-10 shrink-0 place-items-center rounded-xl ${tint}`}><Icon size={21} /></span>;
}

const columns = 'md:grid md:grid-cols-[minmax(0,1fr)_9rem_6rem_5rem] xl:grid-cols-[minmax(0,1fr)_9rem_9rem_7rem_5rem]';

export function ArchiveFiles({ files, grid, stars, toggle }: {
  files: ArchiveFile[]; grid: boolean; stars: string[]; toggle: (id: string) => void;
}) {
  const { t, lang } = useApp();
  const dates = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-JO' : 'en-GB', { dateStyle: 'medium' });
  return (
    <div className={grid ? 'grid gap-3 sm:grid-cols-2 xl:grid-cols-3' : ''}>
      {!grid && <div className={`${columns} hidden items-center gap-3 rounded-lg bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-500 dark:bg-slate-800 dark:text-slate-300`}>
        <span>{t('اسم الملف', 'Name')}</span>
        <span className="hidden xl:block">{t('رفعه', 'Uploaded by')}</span>
        <span>{t('الحالة', 'Status')}</span>
        <span>{t('تاريخ الرفع', 'Uploaded')}</span>
        <span />
      </div>}
      {files.map(file => {
        const starred = stars.includes(file.id);
        const review = file.canReview && file.status === 'pending_review';
        const action=t('اسأل فِكر','Ask Fikr');
        const starLabel = starred ? t('إزالة من المفضلة', 'Unstar') : t('إضافة للمفضلة', 'Star');
        return (
          <article key={file.id} className={`relative flex flex-wrap items-center gap-3 border-slate-100 p-3 text-sm transition hover:bg-blue-50/60 focus-within:bg-blue-50/60 dark:border-slate-800 dark:hover:bg-slate-800 dark:focus-within:bg-slate-800 ${grid ? 'rounded-xl border shadow-xs' : columns + ' border-b last:border-0'}`}>
            <Link href={`/document?docId=${file.id}`} className={`flex min-w-0 items-center gap-3 after:absolute after:inset-0 ${grid ? 'w-full flex-col py-4 text-center' : 'w-full'}`}>
              <FileIcon name={file.fileName} />
              <div className="min-w-0 max-w-full">
                <bdi title={file.fileName} className="block truncate font-bold">{file.fileName}</bdi>
                <div className="mt-1 flex gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span dir="ltr" className="shrink-0">{formatBytes(file.fileSize)}</span>
                  {file.revision > 1 && <span className="shrink-0">{t('إصدار','v')} {file.revision}</span>}
                  <span className="truncate" title={file.programName}>{file.programName}</span>
                </div>
              </div>
            </Link>
            <span className={`truncate text-xs text-slate-500 dark:text-slate-400 ${grid ? 'w-full text-center' : 'hidden xl:block'}`} title={file.uploadedBy}>{file.uploadedBy}</span>
            <div>{review?<Link className="relative inline-flex items-center gap-1 rounded-lg bg-blue-50 px-2 py-1.5 text-xs font-bold text-blue-700 hover:bg-blue-100 dark:bg-blue-950 dark:text-blue-200" href={'/ocr-review?docId='+file.id}><ClipboardCheck size={15}/>{file.isMine?t('اعتماد ملفي','Review mine'):t('مراجعة','Review')}</Link>:file.indexDelayed?<span className="text-xs font-bold text-amber-700 dark:text-amber-300">{t('تأخرت الفهرسة','Indexing delayed')}</span>:<StatusBadge status={file.status} lang={lang} />}</div>
            <time dateTime={file.createdAt} className="text-xs text-slate-500 dark:text-slate-400">{dates.format(new Date(file.createdAt))}</time>
            <div className="relative ms-auto flex items-center">
              {file.status === 'indexed' && (
                <Link title={action} aria-label={action} href={`/chat?docId=${file.id}`}
                  className="rounded-lg p-2 text-blue-600 hover:bg-blue-500/10 dark:text-blue-400">
                  <Sparkles size={17} />
                </Link>
              )}
              <button title={starLabel} aria-label={starLabel} aria-pressed={starred} onClick={() => toggle(file.id)}
                className="rounded-lg p-2 text-slate-400 hover:bg-amber-500/10 hover:text-amber-500">
                <Star size={17} className={starred ? 'fill-amber-400 text-amber-400' : ''} />
              </button>
            </div>
          </article>
        );
      })}
    </div>
  );
}
