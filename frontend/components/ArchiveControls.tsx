'use client';

import {PdfOptions,isPdf,type PdfMode} from "./PdfMode";
import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FilePenLine, History, Trash2, Upload } from 'lucide-react';
import { useApp } from './AppShell';
import { api, buttonClass, Card, formatDate, Notice, StatusBadge, type DocumentStatus } from './ui';

interface Version {
  id:string;
  revision:number;
  fileName:string;
  status:DocumentStatus;
  createdAt:string;
  uploadedBy:string;
  reviewedAt:string|null;
  reviewedBy:string|null;
  published:boolean;
}

export interface ArchiveDetails {
  id:string;
  revision:number;
  published:boolean;
  canRevise:boolean;
  versions:Version[];
  programs:{id:string;name:string;manage:boolean;step:number}[];
}

const secondary = 'flex w-full items-center justify-center gap-2 rounded-lg border border-slate-300 p-2 text-sm font-bold hover:bg-blue-500/10 disabled:opacity-50 dark:border-slate-700';

export default function ArchiveControls({doc}:{doc:ArchiveDetails}) {
  const {t,lang} = useApp();
  const router = useRouter();
  const managed = doc.programs.filter(p=>p.manage);
  const [selected,setSelected] = useState<string[]>([]);
  const [reason,setReason] = useState('');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [pdfMode,setPdfMode]=useState<PdfMode>("missing_text");
  const [file,setFile] = useState<File|null>(null);

  async function run(action:'withdraw'|'text'|'replace') {
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      if (action==='withdraw') {
        await api('/api/archive',{method:'POST',json:{
          action, documentId:doc.id, reason:reason.trim(),
          programs:managed.filter(p=>selected.includes(p.id)).map(({id,step})=>({id,step})),
        }});
        router.replace('/trash');
        return;
      }
      const form = new FormData();
      form.append('mode',action);
      if (action==='replace' && file) {form.append('file',file);if(isPdf(file))form.append('pdfMode',pdfMode);}
      const {id}=await api<{id:string}>(`/api/documents/${doc.id}/versions`,{method:'POST',body:form});
      router.push(`/${action==='text'?'ocr-review':'document'}?docId=${id}${action==='replace'?'&review=1':''}`);
    } catch(e) {
      setBusy(false);
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return <>
    <Card title={<span className="flex items-center gap-2"><History size={18}/>{t('سجل الإصدارات','Version history')}</span>}>
      <ol className="max-h-72 space-y-2 overflow-auto text-xs">
        {doc.versions.map(v=><li key={v.id}>
          <Link href={`/document?docId=${v.id}`} aria-current={v.id===doc.id?'page':undefined}
            className="block space-y-1 rounded-xl border border-slate-200 p-3 hover:border-blue-400 aria-[current]:border-blue-500 aria-[current]:bg-blue-500/5 dark:border-slate-700">
            <div className="flex items-center justify-between gap-2 font-bold">
              <span>{t('إصدار','Version')} {v.revision}</span>
              {v.published ? <span className="text-emerald-600 dark:text-emerald-400">{t('المعتمد الحالي','Published')}</span> :
                v.status==='indexed' ? t('سابق','Previous') : <StatusBadge status={v.status} lang={lang}/>}
            </div>
            <bdi className="block truncate">{v.fileName}</bdi>
            <p>{v.uploadedBy} · {formatDate(v.createdAt,lang)}</p>
            {v.reviewedBy && <p>{t('اعتمد بواسطة','Approved by')} {v.reviewedBy} · {formatDate(v.reviewedAt,lang)}</p>}
          </Link>
        </li>)}
      </ol>
      {doc.canRevise && <details className="mt-4 space-y-3 text-sm">
        <summary className="cursor-pointer font-bold text-blue-600 dark:text-blue-400">{t('إنشاء إصدار جديد','Create a version')}</summary>
        <p>{t('يبقى الإصدار المعتمد متاحًا حتى تعتمد النسخة الجديدة وتكتمل فهرستها. تحتفظ كل الإصدارات بنفس البرامج وحالة السحب.','The current version remains live until the new one is approved and indexed. All versions share destinations and withdrawals.')}</p>
        <button className={secondary} disabled={busy} onClick={()=>run('text')}><FilePenLine size={16}/>{t('تعديل النص المعتمد','Edit approved text')}</button>
        <label className="block">{t('أو اختر ملفًا بديلًا','Or choose a replacement file')}
          <input type="file" disabled={busy} className="mt-2 block w-full text-xs file:me-2 file:rounded file:bg-blue-100 file:p-2 file:text-blue-800"
            onChange={e=>{setFile(e.target.files?.[0]??null);setPdfMode('missing_text')}}/>
        </label>
        {file&&isPdf(file)&&<PdfOptions value={pdfMode} onChange={setPdfMode} disabled={busy}/>}
        <button className={secondary} disabled={busy||!file} onClick={()=>run('replace')}><Upload size={16}/>{t('رفع كإصدار جديد','Upload new version')}</button>
      </details>}
    </Card>

    {!!managed.length && <Card>
      <details className="space-y-3 text-sm">
        <summary className="cursor-pointer font-bold text-red-600 dark:text-red-400">
          <Trash2 size={16} className="me-1 inline"/>{t('سحب المستند','Withdraw document')}
        </summary>
        <p>{t('سيُحجب الملف بكل إصداراته عن البرامج المحددة وعن بحث فِكر فيها. يمكنك استعادته من السلة.','All versions will be hidden in the selected programs, including in Fikr. Restore from Trash.')}</p>
        <label className="flex gap-2 font-bold">
          <input type="checkbox" checked={managed.every(p=>selected.includes(p.id))}
            onChange={e=>setSelected(e.target.checked?managed.map(p=>p.id):[])}/>
          {t('كل البرامج التي أديرها','All programs I manage')}
        </label>
        {managed.map(p=><label key={p.id} className="flex gap-2"><input type="checkbox" checked={selected.includes(p.id)}
          onChange={e=>setSelected(e.target.checked?[...selected,p.id]:selected.filter(x=>x!==p.id))}/><bdi>{p.name}</bdi></label>)}
        <label className="block">{t('سبب السحب (مطلوب)','Reason (required)')}
          <textarea maxLength={500} value={reason} onChange={e=>setReason(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2"/>
        </label>
        <button className={buttonClass+' w-full bg-red-600! hover:bg-red-700!'} disabled={busy||!selected.length||!reason.trim()} onClick={()=>run('withdraw')}>
          {t('تأكيد النقل للسلة','Confirm move to trash')}
        </button>
      </details>
    </Card>}
    {busy && <Notice tone="info">{t('جارٍ الحفظ…','Saving…')}</Notice>}
    {error && <Notice>{error}</Notice>}
  </>;
}
