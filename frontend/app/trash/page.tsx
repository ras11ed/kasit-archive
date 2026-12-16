'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { RotateCcw, Trash2 } from 'lucide-react';
import AppShell, { useApp } from '@/components/AppShell';
import { api, buttonClass, Card, formatDate, Notice } from '@/components/ui';

type Item = {
  id:string; documentId:string; programId:string; program:string; fileName:string;
  actor:string; withdrawnAt:string; reason:string|null; step:number; withdrawn:boolean;
};

function Trash() {
  const {t,lang}=useApp();
  const [items,setItems]=useState<Item[]|null>(null);
  const [history,setHistory]=useState<Item[]>([]);
  const [log,setLog]=useState(false);
  const [refresh,setRefresh]=useState(0);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState('');
  useEffect(()=>{
    api<{items:Item[];history:Item[]}>('/api/archive').then(r=>{setItems(r.items);setHistory(r.history);}).catch(e=>setError(e.message));
  },[refresh]);
  async function restore(item:Item) {
    setBusy(item.id);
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
    <h1 className="flex items-center gap-2 text-2xl font-extrabold"><Trash2/>{t('سلة المحذوفات','Trash')}</h1>
    <p>{t('الاستعادة ترجع الملف للبرنامج المذكور فقط. يستخدم فِكر آخر إصدار معتمد ومفهرس.','Restore returns the file only to the listed program. Fikr uses the latest approved, indexed version.')}</p>
    {error && <Notice>{error}</Notice>}
    {!items && !error && <p>{t('جارٍ التحميل…','Loading…')}</p>}
    <button className="font-bold text-blue-600" onClick={()=>setLog(!log)}>{log?t('الرجوع للسلة','Back to trash'):t('سجل السحب والاستعادة','Withdrawal and restoration log')}</button>
    {(log?history:items)?.length===0 && <Card>{log?t('لا توجد عمليات','No events'):t('السلة فارغة','Trash is empty')}</Card>}
    {(log?history:items)?.map(item=><Card key={item.id}>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1 space-y-1 text-sm">
          <h2 className="break-all font-extrabold"><bdi>{item.fileName}</bdi></h2>
          <bdi className="block text-blue-600 dark:text-blue-400">{item.program}</bdi>
          <p>{item.actor} · {formatDate(item.withdrawnAt,lang)}</p>
          <p className="break-all">{item.withdrawn?t('سبب السحب','Withdrawal reason'):t('تمت الاستعادة','Restored')} <bdi>{item.reason}</bdi></p>
        </div>
        {!log && <button disabled={!!busy} className={buttonClass} onClick={()=>restore(item)}>
          <RotateCcw size={16} className="me-2 inline"/>{busy===item.id?'…':t('استعادة','Restore')}
        </button>}
      </div>
    </Card>)}
  </div>;
}

export default function Page(){ return <AppShell><Trash/></AppShell>; }
