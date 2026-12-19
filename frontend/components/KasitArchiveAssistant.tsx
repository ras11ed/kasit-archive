'use client';

import Mark from './FikrMark';
import { ChartNoAxesCombined, FileUp, ScanText, BookOpenCheck } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { useApp } from './AppShell';
import {readinessIntent} from '@/lib/readiness';
import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import type { Attachment } from './ChatAttachment';
import { api, ApiError, type DocumentStatus } from './ui';

const Evidence = dynamic(()=>import('./Evidence'),{loading:()=> <div className="h-20 animate-pulse rounded-xl bg-blue-100 dark:bg-slate-800"/>});
const RichContent = dynamic(() => import('./RichContent'));
const ArchiveDialog = dynamic(() => import('./ChatAttachment').then(m => m.ArchiveDialog));
const AttachmentCard = dynamic(() => import('./ChatAttachment').then(m => m.AttachmentCard));

interface Source {
  revision?:number;
  reference: number;
  documentId: string;
  fileName: string;
  location: string;
}

interface Message {
  role: 'user' | 'assistant';
  content: string;
  sources?: Source[];
  report?: boolean;
  missing?: boolean;
  error?: boolean;
  attachment?: Attachment;
  scope?: string;
  scopeName?: string;
}

// Several cited passages can come from the same page: list each file/page once.
function groupSources(sources: Source[]) {
  const groups = new Map<string, Source & { key: string; references: number[] }>();
  for (const s of sources) {
    const key = `${s.documentId}|${s.location}`;
    const group = groups.get(key) ?? { ...s, key, references: [] };
    group.references.push(s.reference);
    groups.set(key, group);
  }
  return [...groups.values()];
}


type ArchiveDoc = { published?:boolean; id: string; fileName: string; status: DocumentStatus };

export default function KasitArchiveAssistant() {
  const { t,lang } = useApp();
  type Saved={id:string;question:string;answer:string|null;sources:Source[]|null;feedback:number|null};
  const [save,setSave]=useState(false);
  const [saved,setSaved]=useState<Saved[]>();
  async function showSaved(id?:string,action?:string){
   try{
    if(id)await api('/api/ai/saved',{method:'POST',json:{id,action}});
    setSaved((await api<{list:Saved[]}>('/api/ai/saved')).list);
   }catch(e){setWarning(String(e))}
  }
  const params = useSearchParams();
  const scope = params.get('docId') ?? '';
  const [reload, setReload] = useState(0);
  const [docs, setDocs] = useState<ArchiveDoc[]>([]);
  const [scopeError, setScopeError] = useState(false);
  const [attachment, setAttachment] = useState<{ file?: File } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [warning, setWarning] = useState('');
  const field = useRef<HTMLTextAreaElement>(null);
  const selected = docs.find(d => d.id === scope);
  const ready = !scope || !!selected;

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      const { documents } = await api<{ documents: ArchiveDoc[] }>('/api/documents?status=indexed&view=picker');
      const id = scope;
      if (id && !documents.some(d => d.id === id)) {
        const { document } = await api<{ document: ArchiveDoc }>('/api/documents/' + encodeURIComponent(id));
        if (document.status === 'indexed' && document.published) documents.unshift(document);
      }
      if (active) {
        setDocs(documents);
        setScopeError(false);
      }
    }
    load().catch(error => {
      if (!active) return;
      if (error instanceof ApiError && error.status < 500) {
        setScopeError(true);
        return;
      }
      timer = setTimeout(() => {
        load().catch(() => { if (active) setScopeError(true); });
      }, 800);
    });
    return () => { active = false; clearTimeout(timer); };
  }, [reload, scope]);

  function changeScope(id: string) {
    window.history.replaceState(null, '', id ? '/chat?docId=' + encodeURIComponent(id) : '/chat');
    field.current?.focus();
  }

  function attach(files?: FileList) {
    setDragging(false);
    if (files && files.length !== 1) {
      setWarning(t('أرفق ملفًا واحدًا في كل مرة.', 'Attach one file at a time.'));
      return;
    }
    setWarning('');
    setAttachment({ file: files?.[0] });
  }

  function prompt(text: string) {
    setInput(text);
    field.current?.focus();
  }

  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [messages, loading]);

  function readiness(question:string) {
    setMessages(prev=>[...prev,{role:'user',content:question,scope:''},{role:'assistant',content:t('بحسب البرامج المتاحة لك','Based on your accessible programs'),report:true,missing:readinessIntent(question)==='missing'}]);
    setInput('');setWarning('');
  }
  const send = async () => {
    const message = input.trim();
    if (!message || loading || !ready) return;
    if (!scope && readinessIntent(message)) {
      readiness(message); return;
    }

    // Previous successful exchanges, for follow-up questions.
    const history = messages.flatMap((m, i) => {
      const reply = messages[i + 1];
      return m.role === 'user' && !m.attachment && m.scope === scope && reply?.role === 'assistant' && !reply.error && !reply.report
        ? [{ question: m.content, answer: reply.content, sourceIds: reply.sources?.map(s => s.documentId) ?? [] }]
        : [];
    });

    setMessages((prev) => [...prev, { role: 'user', content: message, scope, scopeName: selected?.fileName }]);
    setInput('');
    setLoading(true);

    try {
      const data = await api<{ reply: string; sources: Source[] }>('/api/ai/chat', {
        method: 'POST',
        json: { save,message, documentId: scope || undefined, history: history.slice(-3) },
      });
      setMessages((prev) => [...prev, { role: 'assistant', content: data.reply, sources: data.sources }]);
    } catch (error) {
      setInput(current => current || message);
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', content: error instanceof ApiError && error.status < 500 ? error.message :
          error instanceof ApiError && error.status === 502
            ? t('تعذّر إكمال الإجابة من المصادر. جرّب تحديد المستند أو السنة وأعد الإرسال.', 'Could not complete the answer. Try specifying a document or year and send again.')
            : t('تعذّر الاتصال بفِكر. أعد إرسال السؤال بعد قليل.', 'Could not reach Fikr. Try sending your question again shortly.'), error: true },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const action = 'flex items-center gap-3 rounded-2xl border border-slate-200 bg-white px-3 py-4 text-start text-xs sm:px-5 sm:text-sm font-bold shadow-sm transition hover:border-blue-400 hover:text-blue-600 dark:border-slate-700 dark:bg-slate-900 dark:hover:text-blue-300';
  return (
    <section className="relative flex h-full flex-col bg-[radial-gradient(ellipse_at_50%_38%,#e1ebef,transparent_68%)] dark:bg-[radial-gradient(ellipse_at_50%_38%,#112e47,transparent_68%)]"
      onDragOver={e => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          if (!attachment && !loading) setDragging(true);
        }
      }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false); }}
      onDrop={e => {
        e.preventDefault();
        setDragging(false);
        if (!attachment && !loading) attach(e.dataTransfer.files);
      }}>
      <div className="mx-auto flex w-full max-w-5xl flex-wrap justify-between gap-2 px-4 pt-4 text-xs text-slate-600 dark:text-slate-300">
      <label><input type="checkbox" checked={save} onChange={e=>setSave(e.target.checked)}/> {t('حفظ الإجابات الموثّقة في حسابي','Save cited answers to my account')}</label>
      <button className="font-bold text-blue-600" onClick={()=>showSaved()}>{t('المحفوظات','Saved answers')}</button></div>
      {saved&&<section className="absolute inset-0 z-20 overflow-auto bg-white p-6 dark:bg-slate-950">
      <button className={action} onClick={()=>setSaved(undefined)}>{t('العودة للمحادثة','Back to chat')}</button>
      {!saved.length&&<p>{t('لا توجد إجابات محفوظة','No saved answers')}</p>}
      {saved.map(row=><article key={row.id} className="mx-auto max-w-3xl space-y-3 border-b border-slate-300 py-6">
       <h3 className="font-bold wrap-anywhere">{row.question}</h3>
       <p className="whitespace-pre-wrap wrap-anywhere">{row.answer??t('المصدر لم يعد متاحًا','Source no longer available')}</p>
       <div className="flex flex-wrap gap-3 text-sm text-blue-600">
       {row.sources&&groupSources(row.sources).map(src=><a key={src.key} href={'/document?docId='+src.documentId}>{src.fileName} · v{src.revision} · {src.location}</a>)}
       {row.answer&&<><button aria-pressed={row.feedback===1} className="aria-pressed:font-black" onClick={()=>showSaved(row.id,'up')}>{t('مفيد','Helpful')}</button><button aria-pressed={row.feedback===-1} className="aria-pressed:font-black" onClick={()=>showSaved(row.id,'down')}>{t('غير مفيد','Unhelpful')}</button></>}
       <button className="text-red-500" onClick={()=>showSaved(row.id,'delete')}>{t('حذف','Delete')}</button>
       </div></article>)}</section>}
      {dragging && <div className="pointer-events-none absolute inset-3 z-20 grid place-items-center rounded-2xl border-2 border-dashed border-blue-500 bg-blue-50/95 text-xl font-black text-blue-800">{t('أفلت الملف لاختيار وجهة الأرشفة', 'Drop a file to choose its destination')}</div>}
      <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 text-sm dark:border-slate-700">
        <div className="flex min-w-0 items-center gap-2 font-bold">
          <Mark small />
          <span className="shrink-0">{t('فِكر', 'Fikr')}</span>
          <span className="text-slate-400">/</span>
          <select value={scope} disabled={loading} onChange={e => changeScope(e.target.value)}
            aria-label={t('نطاق البحث', 'Search scope')}
            className="min-w-0 max-w-[42vw] truncate rounded-lg bg-transparent py-1 text-slate-600 dark:bg-slate-950 dark:text-slate-300">
            <option value="">{t('كل الأرشيف المتاح', 'All accessible documents')}</option>
            {!ready && <option value={scope}>{t('المستند غير متاح حاليًا', 'Document currently unavailable')}</option>}
            {docs.map(d => <option key={d.id} value={d.id}>{d.fileName}</option>)}
          </select>
        </div>
        <button disabled={loading} className="shrink-0 rounded-lg px-2 py-2 text-xs font-bold text-blue-600 hover:bg-blue-100 dark:text-blue-300 dark:hover:bg-slate-800" onClick={() => {
          setMessages([]);
          setInput('');
          setWarning('');
          changeScope('');
        }}>＋ {t('محادثة جديدة', 'New chat')}</button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-6 px-4 py-4">
          {!messages.length && (
            <div className="my-auto text-center">
              <Mark />
              <h1 className="mt-4 text-3xl font-black leading-relaxed sm:text-4xl">
                {t('أهلًا، أنا ', 'Hello, I’m ')}<span className="text-blue-600 dark:text-blue-300">{t('فِكر', 'Fikr')}</span>
              </h1>
              <p className="mx-auto mt-2 max-w-lg text-sm leading-7 text-slate-600 dark:text-slate-300">
                {t('اسألني عن مستنداتك وسأجيبك مع المصادر، أو اسحب ملفًا هنا لأرشفته.', 'Ask a question for answers with sources, or drop a file here to archive it.')}
              </p>
              <div className="mx-auto mt-7 grid max-w-lg grid-cols-2 gap-3 [&>*:last-child:nth-child(odd)]:col-span-2">
                {!scope&&<button className={action} onClick={()=>readiness(t('ما مدى جاهزية البرامج للاعتماد؟','Show accreditation readiness'))}><ChartNoAxesCombined size={19} className="shrink-0 text-blue-500"/>{t('تقرير الجاهزية','Readiness report')}</button>}
                <button className={action} onClick={() => attach()}><FileUp size={19} className="shrink-0 text-blue-500"/>{t('أرشفة ملف', 'Archive a file')}</button>
                <button className={action} onClick={() => prompt(selected ? t('لخّص أهم النقاط في هذا المستند مع المصادر.', 'Summarize this document with sources.') : t('لخّص ما ورد في الأرشيف عن ', 'Summarize the archive findings on '))}><ScanText size={19} className="shrink-0 text-violet-500"/>{t('تلخيص', 'Summarize')}</button>
                <button className={action} onClick={() => prompt(t('ما الذي ورد في المستندات عن ', 'What do the documents say about '))}><BookOpenCheck size={19} className="shrink-0 text-teal-500"/>{t('بحث بالمصادر', 'Find sources')}</button>
              </div>
            </div>
          )}
          {messages.map((m, i) => m.attachment ? (
            <AttachmentCard key={i} item={m.attachment} disabled={loading} ask={() => {
              const item = m.attachment!;
              setDocs(prev => [{ id: item.id, fileName: item.name, status: 'indexed' }, ...prev.filter(d => d.id !== item.id)]);
              changeScope(item.id);
            }} />
          ) : (
            <div key={i} className={m.role === 'user' ? 'flex justify-end' : 'flex items-start gap-3'}>
              {m.role === 'assistant' && <Mark small />}
              <div className={m.role === 'user' ? 'max-w-[88%] whitespace-pre-wrap rounded-2xl rounded-ee-sm bg-blue-600 px-5 py-3 text-white wrap-anywhere' : m.error ? 'text-red-600' : 'min-w-0 flex-1'}>
                {m.role === 'user' && m.scopeName && <div className="mb-1 truncate text-xs text-blue-100">{m.scopeName}</div>}
                {m.role === 'assistant' && !m.error ? <RichContent content={m.content} format="markdown" /> : <bdi>{m.content}</bdi>}
                {m.report&&<div className="mt-3"><Evidence report missing={m.missing}/></div>}
                {!!m.sources?.length && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button className="text-xs font-bold text-blue-600" onClick={()=>import('@/lib/export-answer').then(r=>r.exportAnswer('Fikr',[[messages[i-1]?.content??''],[m.content],...groupSources(m.sources!).map(s=>[s.fileName,'v'+s.revision,s.location,location.origin+'/document?docId='+s.documentId])],lang==='ar')).catch(e=>setWarning(String(e)))}>Word ↓</button>
                    {groupSources(m.sources).map(s => (
                      <a key={s.key} href={`/document?docId=${s.documentId}`} target="_blank" rel="noopener" className="max-w-full truncate rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-bold text-blue-700 hover:underline dark:border-blue-900 dark:bg-blue-950 dark:text-blue-200">
                        [{s.references.join(', ')}] <bdi>{s.fileName}</bdi> · v{s.revision} · {s.location} ↗
                      </a>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))}
          {loading && <div role="status" className="animate-pulse text-sm font-bold text-blue-500">{t('أبحث في المستندات…', 'Searching documents…')}</div>}
          <div ref={endRef} />
        </div>
      </div>
      <div className="mx-auto w-full max-w-3xl px-4 pb-3 pt-2 max-lg:pb-14">
        {warning && <p role="alert" className="mb-2 text-sm text-amber-700 dark:text-amber-400">{warning}</p>}
        {scopeError && <p role="alert" className="mb-2 text-sm text-amber-700 dark:text-amber-400">
          {t('تعذّر تحميل قائمة المستندات.', 'Could not load the document list.')}
          <button type="button" className="ms-2 font-bold underline" onClick={() => {
            setScopeError(false);
            setReload(n => n + 1);
          }}>{t('إعادة المحاولة', 'Retry')}</button>
        </p>}
        <form onSubmit={e => { e.preventDefault(); send(); }}
          className="rounded-3xl border border-slate-200 bg-white p-3 shadow-[0_8px_36px_#102f4b12] focus-within:border-blue-400 focus-within:ring-4 focus-within:ring-blue-500/10 dark:border-slate-700 dark:bg-slate-900">
          <textarea ref={field} value={input} rows={2} maxLength={3000} dir="auto"
            className="block max-h-40 w-full resize-none bg-transparent px-2 pt-1 text-start leading-7 outline-none"
            onChange={e => setInput(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send();
              }
            }}
            onPaste={e => {
              if (e.clipboardData.files.length && !loading) {
                e.preventDefault();
                attach(e.clipboardData.files);
              }
            }}
            aria-label={t('رسالتك', 'Message')} placeholder={t('اكتب سؤالك لفِكر…', 'Ask Fikr…')} />
          <div className="mt-2 flex items-center justify-between gap-2">
            <button type="button" disabled={loading} onClick={() => attach()} className="flex items-center gap-2 rounded-full bg-slate-100 px-4 py-2 text-sm font-bold hover:bg-blue-100 disabled:opacity-50 dark:bg-slate-800 dark:hover:bg-slate-700">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><path d="m21 11-9 9a6 6 0 0 1-8.5-8.5l9-9a4 4 0 0 1 5.7 5.7l-9 9a2 2 0 0 1-2.8-2.8L15 6"/></svg>
              {t('إرفاق وأرشفة', 'Attach & archive')}
            </button>
            <button disabled={loading || !input.trim() || !ready} aria-label={t('إرسال', 'Send')} className="grid size-11 place-items-center rounded-full bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-40">
              <svg width="22" height="22" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" fill="none" aria-hidden><path d="M12 20V4m-7 7 7-7 7 7"/></svg>
            </button>
          </div>
        </form>
        <p className="mt-2 text-center text-xs text-slate-500 dark:text-slate-400">{t('يبحث فِكر في الملفات المعتمدة والمفهرسة فقط. تحقّق من المصادر.', 'Fikr searches approved, indexed files only. Check the sources.')}</p>
      </div>
      {attachment && <ArchiveDialog file={attachment.file} close={() => setAttachment(null)} done={item => {
        setAttachment(null);
        setMessages(prev => [...prev, { role: 'user', content: '', attachment: item }]);
      }} />}
    </section>
  );
}
