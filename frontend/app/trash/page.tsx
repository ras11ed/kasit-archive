'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { RotateCcw, Trash2 } from 'lucide-react';
import AppShell, { useApp } from '@/components/AppShell';
import { api, buttonClass, Card, formatDate, Notice } from '@/components/ui';

type Item = {
  id:string; archiveId:string; documentId:string; programId:string; program:string; fileName:string;
  actor:string; withdrawnAt:string; reason:string|null; step:number; withdrawn:boolean;
};

function Trash() {
  const {t,lang,isAdmin}=useApp();
  const [confirming,setConfirming]=useState('');
  const [name,setName]=useState('');
  const [message,setMessage]=useState('');
  const [items,setItems]=useState<Item[]|null>(null);
  const [history,setHistory]=useState<Item[]>([]);
  const [log,setLog]=useState(false);
  const [refresh,setRefresh]=useState(0);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState('');
  useEffect(()=>{
    api<{items:Item[];history:Item[]}>('/api/archive').then(r=>{setItems(r.items);setHistory(r.history);}).catch(e=>setError(e.message));
  },[refresh]);
  async function purge(item:Item) {
    if (busy || name!==item.fileName || confirming!==item.id) return;
    setBusy(item.id);
    setMessage('');
    setError('');
    try {
      const result = await api<{pending:boolean}>('/api/archive',{method:'DELETE',json:{
        documentId:item.documentId,eventId:item.id,confirmation:name,
      }});
      setItems(prev=>prev?.filter(row=>row.archiveId!==item.archiveId)??[]);
      setHistory(prev=>prev.filter(row=>row.archiveId!==item.archiveId));
      setMessage(result.pending?t('حُذفت السجلات، وتنظيف التخزين بانتظار إعادة المحاولة.','Records deleted. Storage cleanup is pending retry.'):t('تم حذف الملف وكل إصداراته نهائيًا.','File and all versions permanently deleted.'));
      setRefresh(x=>x+1);
    } catch(e) {
      setError(e instanceof Error?e.message:String(e));
    } finally { setBusy(''); setConfirming(''); setName(''); }
  }
  async function restore(item:Item) {
    setBusy(item.id);
    setMessage(''); setConfirming('');
    setError('');
    try {
      await api('/api/archive',{method:'POST',json:{
        action:'restore', documentId:item.documentId, programs:[{id:item.programId,step:item.step}],
      }});
      setItems(prev=>prev?.filter(row=>row.id!==item.id)??[]);
      setRefresh(x=>x+1);
    } catch(e) {
      setError(e instanceof Error?e.message:String(e));
    } finally { setBusy(''); }
  }
  return <div className="mx-auto max-w-4xl space-y-4 pb-16">
    <Link href="/dashboard" className="text-sm font-bold text-blue-600">{t('العودة إلى ملفاتي','Back to My files')}</Link>
    <header className="rounded-2xl border border-blue-100 bg-linear-to-l from-blue-50 to-white p-5 dark:border-blue-900 dark:from-blue-950 dark:to-slate-900">
    <h1 className="flex items-center gap-2 text-2xl font-extrabold"><Trash2/>{t('سلة المحذوفات','Trash')}</h1>
    <p className="mt-2 text-sm leading-7 text-slate-600 dark:text-slate-300">{t('الاستعادة ترجع الملف للبرنامج المذكور فقط. يستخدم فِكر آخر إصدار معتمد ومفهرس.','Restore returns the file only to the listed program. Fikr uses the latest approved, indexed version.')}</p>
    </header>
    {message && <p role="status" className="text-sm font-bold">{message}</p>}
    {error && <Notice>{error}</Notice>}
    {!items && !error && <p>{t('جارٍ التحميل…','Loading…')}</p>}
    <button className="font-bold text-blue-600" onClick={()=>{setLog(!log);setConfirming('')}}>{log?t('الرجوع للسلة','Back to trash'):t('سجل السحب والاستعادة','Withdrawal and restoration log')}</button>
    {(log?history:items)?.length===0 && <Card>{log?t('لا توجد عمليات','No events'):t('السلة فارغة','Trash is empty')}</Card>}
    {(log?history:items)?.map(item=><Card key={item.id}>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1 space-y-1 text-sm">
          <h2 className="break-all font-extrabold"><bdi>{item.fileName}</bdi></h2>
          <bdi className="block text-blue-600 dark:text-blue-400">{item.program}</bdi>
          <p>{item.actor} · {formatDate(item.withdrawnAt,lang)}</p>
          <p className="break-all">{item.withdrawn?t('سبب السحب','Withdrawal reason'):t('تمت الاستعادة','Restored')} <bdi>{item.reason}</bdi></p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
        {!log && <button disabled={!!busy} className={buttonClass} onClick={()=>restore(item)}>
          <RotateCcw size={16} className="me-2 inline"/>{busy===item.id?'…':t('استعادة','Restore')}
        </button>}
        {!log && isAdmin && <button disabled={!!busy} className="inline-flex items-center gap-2 rounded-xl border border-red-200 px-4 py-2.5 text-sm font-bold text-red-700 hover:bg-red-50 dark:border-red-900 dark:text-red-300 dark:hover:bg-red-950" onClick={()=>{setConfirming(item.id);setName('');setError('');setMessage('')}}>
          <Trash2 size={16}/>{t('حذف نهائي','Delete permanently')}
        </button>}
        </div>
      </div>
      {!log && isAdmin && confirming===item.id && <div className="mt-4 space-y-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm dark:border-red-900 dark:bg-red-950/40">
        <p className="font-bold">{t('لا يمكن التراجع. سيُحذف الأصل وكل الإصدارات ونتائج الاستخراج والمراجعات والفهرس وإجابات فِكر المرتبطة. يجب سحب الملف من كل البرامج أولًا.','This permanently deletes the original, all versions, extraction, reviews, search index and linked Fikr answers. Withdraw from every program first.')}</p>
        <label className="block">{t('اكتب اسم الملف كاملًا للتأكيد','Type the full filename to confirm')}
          <input dir="auto" autoComplete="off" className="mt-2 block w-full rounded-lg border border-red-200 bg-white p-2 dark:bg-slate-900" value={name} onChange={e=>setName(e.target.value)}/>
        </label>
        <button className="rounded-lg bg-red-700 px-4 py-2 font-bold text-white disabled:opacity-45" disabled={!!busy||name!==item.fileName} onClick={()=>purge(item)}>{busy?'…':t('تأكيد الحذف النهائي','Confirm permanent deletion')}</button>
        <button disabled={!!busy} className="ms-4 font-bold" onClick={()=>setConfirming('')}>{t('إلغاء','Cancel')}</button>
      </div>}
    </Card>)}
  </div>;
}

export default function Page(){ return <AppShell><Trash/></AppShell>; }
