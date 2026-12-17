'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  Sparkles, ClipboardCheck, FileCheck2, ArrowDownWideNarrow, ChevronDown, ChevronRight, Files, Folder, FolderOpen, FolderTree,
  HardDrive, LayoutGrid, List, Search, SlidersHorizontal, Star, UploadCloud, X, Trash2,
} from 'lucide-react';
import AppShell, { useApp, usePreference } from '@/components/AppShell';
import { ArchiveFiles, type ArchiveFile } from '@/components/ArchiveFiles';
import { departmentNames } from '@/components/UploadForm';
import { api, BUSY_STATUSES, Notice, STATUS, type DocumentStatus } from '@/components/ui';

interface Program {
  id: string;
  name: string;
  department: string;
  departmentId: string;
  departmentName: string;
  canUpload: boolean;
}

const tones = ['text-blue-500', 'text-[#408a89]', 'text-[#627b94]', 'text-[#be9655]'];
const control = 'inline-flex shrink-0 items-center gap-2 rounded-lg border border-slate-200 px-2 py-2 text-xs font-bold hover:bg-slate-50 sm:px-3 max-sm:[&_svg]:hidden dark:border-slate-700 dark:hover:bg-slate-800';
const active = 'bg-blue-100/80 text-blue-700 dark:bg-blue-500/20 dark:text-blue-300';
const idle = 'text-slate-600 hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-slate-800';
const nav = 'flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-start text-sm font-semibold ';
const muted = 'text-xs text-slate-500 dark:text-slate-400';

function FolderArt({ tone }: { tone: string }) {
  return <svg viewBox="0 0 52 44" className={`w-10 transition-transform group-hover:-translate-y-1 ${tone}`} aria-hidden>
    <path fill="currentColor" d="M2 8Q2 3 7 3H19L25 9H45Q50 9 50 14V36Q50 41 45 41H7Q2 41 2 36Z" />
    <rect x="6" y="12" width="40" height="25" rx="3" fill="white" />
    <rect x="8" y="15" width="36" height="20" rx="2" fill="#e2e8f0" />
    <path fill="currentColor" d="M1 21Q1 17 5 17H47Q51 17 51 21L49 37Q49 41 44 41H8Q3 41 3 37Z" />
    <path fill="white" opacity=".19" d="M1 21Q1 17 5 17H47Q51 17 51 21L49 37Q49 41 44 41H8Q3 41 3 37Z" />
  </svg>;
}

function Dashboard() {
  const { t, lang, me, isAdmin } = useApp();
  const folder = useSearchParams().get('folder') ?? '';
  const [documents, setDocuments] = useState<ArchiveFile[] | null>(null);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('new');
  const [layout, setLayout] = usePreference<'list' | 'grid'>('kasit:layout', 'list');
  const grid = layout === 'grid';
  const [tree, setTree] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [saved, save] = usePreference<string>('kasit:stars:' + me?.user.id, '');
  const stars = saved.split(',').filter(Boolean);

  function toggle(id: string) {
    const next = stars.includes(id) ? stars.filter(x => x !== id) : [...stars, id];
    if (me) save(next.join(','));
  }

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const catalog = api<{ programs: Program[] }>('/api/programs');
    const load = () =>
      Promise.all([catalog, api<{ documents: ArchiveFile[] }>('/api/documents')])
        .then(([data, { documents }]) => {
          if (stopped) return;
          setPrograms(data.programs.filter(p => p.canUpload));
          setDocuments(documents);
          if (documents.some(d => BUSY_STATUSES.includes(d.status) && !d.indexDelayed)) timer = setTimeout(load, 4000);
        })
        .catch(e => { if (!stopped) setError(e.message); });
    load();
    return () => { stopped = true; clearTimeout(timer); };
  }, []);

  const departments = [...new Map(programs.map(p => [p.departmentId, p])).values()];
  const programsOf = (id: string) => programs.filter(p => p.departmentId === id);
  const departmentName = (p: Program) => t(departmentNames[p.department] ?? p.departmentName, p.departmentName);
  const program = programs.find(p => p.id === folder);
  const department = departments.find(p => p.departmentId === (program?.departmentId ?? folder));
  const starred = folder === 'starred';
  const root = t('مكتبة المستندات', 'Document library');
  const favorites = t('المفضلة', 'Starred');
  const title = starred ? favorites : program?.name ?? (department ? departmentName(department) : root);
  const all = documents ?? [];
  const mine=all.filter(d=>d.canReview&&d.isMine&&d.status==="pending_review");
  const filesUnder = (children: Program[]) => all.filter(d => children.some(p => d.programIds.includes(p.id)));
  const scoped = starred ? all.filter(d => stars.includes(d.id)) : program ? filesUnder([program]) :
    department ? filesUnder(programsOf(department.departmentId)) : all;
  const keyword = query.trim().toLowerCase();
  const [matches,setMatches]=useState<{q:string;ids:string[];failed?:boolean}>();
  const [dates,showDates]=useState(false);
  const [from,setFrom]=useState('');
  const [until,setUntil]=useState('');
  useEffect(()=>{
   if(keyword.length<2||keyword.length>180)return;
   const ctrl=new AbortController();
   const timer=setTimeout(()=>api<{ids:string[]}>('/api/insights?q='+encodeURIComponent(keyword),{signal:ctrl.signal})
   .then(r=>{if(!ctrl.signal.aborted)setMatches({q:keyword,ids:r.ids})})
   .catch(()=>{if(!ctrl.signal.aborted)setMatches({q:keyword,ids:[],failed:true})}),400);
   return ()=>{clearTimeout(timer);ctrl.abort()};
  },[keyword]);
  const visible = scoped.filter(d => (filter === 'all' || d.status === filter) && (!from||d.createdAt.slice(0,10)>=from)&&(!until||d.createdAt.slice(0,10)<=until)&&([d.fileName,d.programName,d.uploadedBy,...Object.values(d.metadata??{})].join(' ').toLowerCase().includes(keyword)||(matches?.q===keyword&&matches.ids.includes(d.id))));
  if (sort === 'name') visible.sort((a, b) => a.fileName.localeCompare(b.fileName, lang, { numeric: true }));
  if (sort === 'old') visible.reverse();
  if (sort === 'size') visible.sort((a, b) => b.fileSize - a.fileSize);
  const folders = starred || program || keyword || filter !== 'all' ? [] : department
    ? programsOf(department.departmentId).map(p => ({ id: p.id, name: p.name, children: [p] }))
    : departments.map(p => ({ id: p.departmentId, name: departmentName(p), children: programsOf(p.departmentId) }));

  function open(id = '', parent?: string) {
    if (id !== folder) window.history.pushState(null, '', id ? '/dashboard?folder=' + encodeURIComponent(id) : '/dashboard');
    setQuery('');
    setFilter('all');setFrom('');setUntil('');showDates(false);
    setTree(false);
    if (parent) setExpanded(prev => ({ ...prev, [parent]: true }));
  }

  return (
    <div className="flex items-start gap-5 pb-16 [&_button]:cursor-pointer">
      <aside className={`${tree ? 'block' : 'hidden'} w-60 shrink-0 rounded-2xl border border-slate-200 bg-white px-2 py-5 shadow-xs dark:border-slate-800 dark:bg-slate-900 max-lg:w-full lg:sticky lg:top-4 lg:block lg:max-h-[90vh] lg:overflow-y-auto`}>
        <div className="mb-5 flex items-center gap-2 px-3 font-extrabold">
          <HardDrive size={20} className="text-blue-500" /> {t('الأرشيف الأكاديمي', 'Academic archive')}
          <button onClick={() => setTree(false)} aria-label={t('إغلاق', 'Close')} className="ms-auto lg:hidden"><X size={20} /></button>
        </div>
        <button className={nav + (!folder ? active : idle)} onClick={() => open()}>
          <Files size={18} />{root}<span className="ms-auto text-xs">{all.length}</span>
        </button>
        <button className={nav + (starred ? active : idle)} onClick={() => open('starred')}>
          <Star size={18} />{favorites}
        </button>
        {(isAdmin || me?.programs.some(p=>p.role==='department_head')) &&
          <Link className={nav + idle} href="/trash"><Trash2 size={18}/>{t('سلة المحذوفات','Trash')}</Link>}
        <h2 className={`mx-3 mt-6 mb-2 border-t border-slate-200 pt-5 font-bold dark:border-slate-800 ${muted}`}>{t('الأقسام الأكاديمية', 'Departments')}</h2>
        {departments.map((p, i) => {
          const id = p.departmentId;
          const expandedNow = expanded[id] ?? department?.departmentId === id;
          const name = departmentName(p);
          return <div key={id}>
            <div className={`flex items-center rounded-lg ${folder === id ? active : idle}`}>
              <button aria-expanded={expandedNow} aria-label={name} onClick={() => setExpanded(prev => ({ ...prev, [id]: !expandedNow }))} className="p-2">
                {expandedNow ? <ChevronDown size={15} /> : <ChevronRight size={15} className="rtl:rotate-180" />}
              </button>
              <button onClick={() => open(id, id)} className="flex flex-1 items-center gap-2 py-2.5 pe-1 text-start text-sm font-semibold">
                <Folder size={17} className={`shrink-0 fill-current ${tones[i % tones.length]}`} />{name}
              </button>
            </div>
            {expandedNow && <div className="ms-10 border-s border-slate-200 ps-2 dark:border-slate-700">
              {programsOf(id).map(child => <button key={child.id} onClick={() => open(child.id, id)}
                className={`flex w-full items-center gap-2 rounded-md p-2 text-start text-xs leading-5 ${folder === child.id ? active : idle}`}>
                <FolderOpen size={15} className="shrink-0" /><bdi>{child.name}</bdi>
              </button>)}
            </div>}
          </div>;
        })}
      </aside>

      <section className={`min-h-[76vh] min-w-0 flex-1 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-6 dark:border-slate-800 dark:bg-slate-900 ${tree ? 'max-lg:hidden' : ''}`}>
        {!folder && <div className="relative isolate mb-5 flex flex-wrap items-center gap-4 overflow-hidden rounded-2xl bg-linear-to-r from-[#0c2565] via-blue-800 to-indigo-700 px-5 py-5 text-white sm:px-6">
          <svg aria-hidden="true" className="pointer-events-none absolute inset-y-0 end-0 -z-10 h-full w-80 opacity-30" viewBox="0 0 320 120" fill="none" preserveAspectRatio="xMidYMid slice">{Array.from({length:14},(_,i)=><path key={i} stroke="#99dfff" strokeWidth=".8" d={`M-20 ${60+i*5} C70 ${-150+i*14} 180 ${270-i*8} 360 ${-24+i*5}`}/>)}</svg>
          <Link href="/chat" className="flex min-w-0 flex-1 items-center gap-4">
            <span className="grid size-12 shrink-0 place-items-center rounded-2xl border border-white/25 bg-white/10"><Sparkles size={26} className="text-cyan-100"/></span>
            <div><strong className="text-xl font-black">{t('اسأل فِكر','Ask Fikr')}</strong>
            <p className="mt-1 text-xs leading-6 text-blue-100 sm:text-sm">{t('ابحث في ملفاتك المعتمدة، أو اطلب تقريرًا عن الأدلة الناقصة.','Search approved files or request a missing evidence report.')}</p></div>
          </Link>
          <div className="flex flex-wrap gap-2 text-xs font-extrabold sm:text-sm">
            <Link href="/chat" className="rounded-xl bg-white px-4 py-2.5 text-blue-800 hover:bg-blue-50">{t('بدء محادثة','Start chat')}</Link>
            <Link href="/quality" className="inline-flex items-center gap-2 rounded-xl border border-white/40 bg-blue-950/25 px-3 py-2.5 hover:bg-blue-950/50"><ClipboardCheck size={16}/>{t('أدلة الجودة','Quality evidence')}</Link>
          </div>
        </div>}
        {!folder&&mine.length>0&&<Link href={'/ocr-review?docId='+mine[0].id} className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-800 hover:border-blue-400 dark:border-blue-900 dark:bg-blue-950/50 dark:text-blue-200">
          <FileCheck2 size={19}/><strong>{t('ملفاتي بانتظار اعتمادي','My files awaiting approval')} ({mine.length})</strong>
          <span className="ms-auto font-bold">{t('ابدأ المراجعة ←','Start review →')}</span>
        </Link>}
        <div className="mb-5 flex flex-wrap items-center gap-3 border-b border-slate-100 pb-5 dark:border-slate-800">
          <button className={control + ' lg:hidden'} onClick={() => setTree(true)}><FolderTree size={16} />{t('المجلدات', 'Folders')}</button>
          <label className="order-last flex w-full items-center gap-3 rounded-xl bg-slate-100 px-4 py-3 text-sm text-slate-500 focus-within:ring-2 focus-within:ring-blue-400 sm:order-none sm:max-w-2xl sm:flex-1 dark:bg-slate-800 dark:text-slate-300">
            <Search size={18} />
            <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder={t('الاسم أو المحتوى أو التصنيف…', 'Name, contents or metadata…')} aria-label={t('بحث', 'Search')} className="min-w-0 flex-1 bg-transparent text-slate-900 outline-none dark:text-white" />
          </label>
          <Link href={department ? '/upload?folder=' + folder : '/upload'} className="ms-auto inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-bold text-white shadow-sm hover:bg-blue-700">
            <UploadCloud size={18} />{t('رفع مستند', 'Upload')}
          </Link>
        </div>
        {folder && <nav className="mb-2 flex flex-wrap items-center gap-2 text-xs font-bold text-slate-500 dark:text-slate-400">
          <button className="hover:text-blue-500" onClick={() => open()}>{root}</button>
          <ChevronRight size={14} className="rtl:rotate-180" />
          {program && department && <><button className="hover:text-blue-500" onClick={() => open(department.departmentId, department.departmentId)}>{departmentName(department)}</button><ChevronRight size={14} className="rtl:rotate-180" /></>}
          <bdi className="max-w-48 truncate">{title}</bdi>
        </nav>}
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-extrabold tracking-tight"><bdi>{title}</bdi></h1>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={control+((dates||from||until)?" "+active:"")} aria-expanded={dates} onClick={()=>showDates(!dates)}>{t("التاريخ","Date")}{(from||until)?" •":""}</button>
            <label className={control}>
              <SlidersHorizontal size={15} />
              <select aria-label={t('الحالة', 'Status')} value={filter} onChange={e => setFilter(e.target.value)} className="cursor-pointer bg-white dark:bg-slate-900">
                <option value="all">{t('كل الحالات', 'All statuses')}</option>
                {(Object.keys(STATUS) as DocumentStatus[]).map(s => <option key={s} value={s}>{STATUS[s][lang]} ({scoped.filter(d => d.status === s).length})</option>)}
              </select>
            </label>
            <label className={control}>
              <ArrowDownWideNarrow size={15} />
              <select aria-label={t('ترتيب', 'Sort')} value={sort} onChange={e => setSort(e.target.value)} className="cursor-pointer bg-white dark:bg-slate-900">
                <option value="new">{t('الأحدث', 'Newest')}</option>
                <option value="old">{t('الأقدم', 'Oldest')}</option>
                <option value="name">{t('الاسم', 'Name')}</option>
                <option value="size">{t('الحجم', 'Size')}</option>
              </select>
            </label>
            <div className="flex rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
              {[List, LayoutGrid].map((Icon, i) => <button key={i} aria-pressed={grid === !!i} aria-label={i ? t('شبكة', 'Grid') : t('قائمة', 'List')}
                className={`rounded-md p-1.5 ${grid === !!i ? 'bg-white text-blue-600 shadow-sm dark:bg-slate-700 dark:text-blue-300' : 'text-slate-500'}`}
                onClick={() => setLayout(i ? 'grid' : 'list')}><Icon size={16} /></button>)}
            </div>
          </div>
        </div>
        {error && <Notice>{error}</Notice>}
        {folders.length > 0 && <>
          <h2 className="mb-3 text-sm font-bold">{t('المجلدات', 'Folders')} <span className={muted}>({folders.length})</span></h2>
          <div className="mb-7 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
            {folders.map((f, i) => {
              const count = filesUnder(f.children).length;
              return <button key={f.id} onClick={() => open(f.id, f.children[0].departmentId)}
                className="group flex flex-col rounded-xl border border-slate-200 p-3 text-start transition-shadow hover:border-blue-300 hover:shadow-md sm:p-4 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-100 dark:hover:border-blue-500">
                <div className="mb-2 flex w-full items-start justify-between">
                  <FolderArt tone={tones[i % tones.length]} />
                  <ChevronRight size={16} className="text-slate-400 group-hover:text-blue-500 rtl:rotate-180" />
                </div>
                <bdi className="line-clamp-3 w-full flex-1 text-sm font-bold leading-6" title={f.name}>{f.name}</bdi>
                <div className={`mt-1 ${muted}`}>{t(`الملفات · ${count}`, `${count} ${count === 1 ? 'file' : 'files'}`)}</div>
              </button>;
            })}
          </div>
        </>}
        <div className="flex flex-wrap items-center gap-3 text-xs empty:hidden not-empty:mb-4">
        {dates&&<>
        <label>{t('من','From')} <input className={control} type="date" value={from} onChange={e=>setFrom(e.target.value)}/></label>
        <label>{t('إلى','To')} <input className={control} type="date" value={until} onChange={e=>setUntil(e.target.value)}/></label>
        {(from||until)&&<button onClick={()=>{setFrom('');setUntil('')}}>{t('مسح التاريخ','Clear dates')}</button>}
        </>}
        {keyword.length>=2&&keyword.length<=180&&<span role="status">{matches?.q!==keyword?t('بحث داخل الملفات…','Searching contents…'):matches.failed?t('تعذر البحث داخل النص','Content search failed'):t('يشمل النص المفهرس','Includes indexed text')}</span>}</div>
        <h2 className="mb-3 text-sm font-bold" aria-live="polite">{keyword ? t('نتائج البحث', 'Search results') : t('الملفات', 'Files')} <span className={muted}>({visible.length})</span></h2>
        {!documents && !error ? <div className="h-44 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800" /> :
          visible.length ? <ArchiveFiles files={visible} grid={grid} stars={stars} toggle={toggle} /> :
          !error && <div className="flex flex-col items-center gap-3 py-12 text-center text-sm text-slate-500 dark:text-slate-400">
            <FolderOpen size={36} />
            {keyword || from || until || filter !== 'all' ? <><p>{t('لا توجد ملفات مطابقة', 'No matching files')}</p>
              <button className={control} onClick={() => open(folder)}>{t('مسح الفلاتر', 'Clear filters')}</button></> :
              starred ? t('اضغط على النجمة بجانب أي ملف لإضافته هنا.', 'Star a file to save it here on this device.') :
              !programs.length ? t('تواصل مع المدير لإسنادك إلى برنامج.', 'Contact your administrator for program access.') : t('هذا المجلد فارغ', 'This folder is empty')}
          </div>}
      </section>
    </div>
  );
}

export default function DashboardPage() {
  return <AppShell><Suspense><Dashboard /></Suspense></AppShell>;
}
