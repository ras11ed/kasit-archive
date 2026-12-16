'use client';

import { useCallback, useEffect, useState } from 'react';

import AppShell, { useApp } from '@/components/AppShell';
import { api, buttonClass, Card, formatDate, inputClass, Notice } from '@/components/ui';

type ProgramRole = 'department_head' | 'authorized_doctor';

interface AdminUser {
  id: string;
  name: string;
  email: string;
  globalRole: 'system_admin' | 'user';
  isActive: boolean;
  pending: boolean;
  createdAt: string;
  programs: { id: string; name: string; role: ProgramRole }[];
}

interface Program {
  id: string;
  name: string;
  department: string;
  departmentId: string;
  departmentName: string;
}

const selectClass = 'rounded-lg border border-slate-300 bg-transparent px-2 py-1 text-xs font-bold dark:border-slate-700 dark:bg-slate-900';

function PrepareAccount({ programs, reload }: { programs: Program[]; reload: () => void }) {
  const { t } = useApp();
  const [email, setEmail] = useState('');
  const [departmentId, setDepartment] = useState('');
  const [programId, setProgram] = useState('');
  const [role, setRole] = useState<ProgramRole>('authorized_doctor');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const departments = [...new Map(programs.map(p => [p.departmentId, p])).values()];
  const choices = programs.filter(p => p.departmentId === departmentId);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !programId) return;
    setBusy(true);
    setMessage('');
    setError('');
    try {
      const result = await api<{ count: number }>('/api/admin/users', { method: 'POST',
        json: { email, departmentId, programId: programId === 'all' ? null : programId, role } });
      setMessage(t(`تم تجهيز حساب ${email} لعدد ${result.count} من البرامج. شارك رابط التفعيل مع صاحب البريد.`,
        `Prepared ${email} for ${result.count} program(s). Share the activation link with the account owner.`));
      setEmail('');
      setProgram('');
      setDepartment('');
      setRole('authorized_doctor');
      reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title={t('تجهيز حساب جديد', 'Prepare a new account')}>
      <form onSubmit={submit} className="space-y-4">
        <fieldset disabled={busy} className="grid gap-3 text-sm font-bold sm:grid-cols-2">
          <label>{t('البريد الإلكتروني', 'Email')}
            <input type="email" required dir="ltr" maxLength={255} className={inputClass} value={email} onChange={e => setEmail(e.target.value)} />
          </label>
          <label>{t('الدور', 'Role')}
            <select className={inputClass} value={role} onChange={e => setRole(e.target.value as ProgramRole)}>
              <option value="authorized_doctor">{t('دكتور مخوّل', 'Authorized doctor')}</option>
              <option value="department_head">{t('رئيس قسم', 'Department head')}</option>
            </select>
          </label>
          <label>{t('القسم', 'Department')}
            <select required className={inputClass} value={departmentId} onChange={e => { setDepartment(e.target.value); setProgram(''); }}>
              <option value="">{t('اختر القسم', 'Select a department')}</option>
              {departments.map(p => <option key={p.departmentId} value={p.departmentId}>{p.department} — {p.departmentName}</option>)}
            </select>
          </label>
          <label>{t('نطاق الصلاحية', 'Access scope')}
            <select required disabled={!departmentId} className={inputClass} value={programId} onChange={e => setProgram(e.target.value)}>
              <option value="">{t('اختر نطاقًا', 'Select scope')}</option>
              <option value="all">{t('جميع برامج القسم الحالية', 'All current department programs')} ({choices.length})</option>
              {choices.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
        </fieldset>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm">{role === 'department_head' ? t('مراجعة واعتماد وسحب واستعادة ضمن البرامج المُدارة', 'Review, approve, withdraw and restore within managed programs') : t('قراءة وبحث ورفع واعتماد ملفاته بنفسه', 'Read, search, upload and approve own files')}</p>
          <button disabled={!programId || busy} className={buttonClass}>{busy ? t('جارٍ الحفظ…', 'Saving…') : t('تجهيز الحساب', 'Prepare account')}</button>
        </div>
        {error && <Notice>{error}</Notice>}
        {message && <Notice tone="info">{message}</Notice>}
      </form>
    </Card>
  );
}

function UserRow({ user, programs, me, onChange }: { user: AdminUser; programs: Program[]; me: string; onChange: () => void }) {
  const { t, lang } = useApp();
  const [programId, setProgramId] = useState('');
  const [role, setRole] = useState<ProgramRole>('authorized_doctor');
  const [error, setError] = useState('');

  const roleLabel = (r: ProgramRole) => (r === 'department_head' ? t('رئيس قسم', 'Department head') : t('دكتور مخوّل', 'Authorized doctor'));

  const run = async (request: Promise<unknown>) => {
    setError('');
    try {
      await request;
      onChange();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const update = (json: object) => run(api(`/api/admin/users/${user.id}`, { method: 'PATCH', json }));
  const assign = () =>
    run(api(`/api/admin/users/${user.id}/programs`, { method: 'PUT', json: { programId, role } })).then(() => setProgramId(''));
  const unassign = (id: string) => run(api(`/api/admin/users/${user.id}/programs?programId=${id}`, { method: 'DELETE' }));

  const self = user.id === me;
  const available = programs.filter((p) => !user.programs.some((up) => up.id === p.id));

  return (
    <tr className={`border-b border-slate-100 align-top last:border-0 dark:border-slate-800 ${user.isActive ? '' : 'opacity-60'}`}>
      <td className="py-3">
        <div className="font-bold">{user.name}</div>
        <div className="text-xs text-slate-500">{user.email}</div>
        {user.pending && <div className="mt-1 text-xs font-bold text-amber-700 dark:text-amber-300">{t('بانتظار التفعيل', 'Pending activation')}</div>}
        <div className="text-xs text-slate-400">{formatDate(user.createdAt, lang)}</div>
      </td>
      <td className="py-3">
        <select value={user.globalRole} disabled={self || user.pending} onChange={(e) => {
          const globalRole = e.target.value;
          if (globalRole !== 'system_admin' || window.confirm(t('منح إدارة جميع الحسابات والمستندات لهذا المستخدم؟', 'Grant full control over users and documents?'))) update({ globalRole });
        }} className={selectClass}>
          <option value="user">{t('مستخدم', 'User')}</option>
          <option value="system_admin">{t('مدير النظام', 'System admin')}</option>
        </select>
      </td>
      <td className="py-3">
        <div className="space-y-1">
          {user.programs.map((p) => (
            <div key={p.id} className="flex items-center gap-2 text-xs">
              <span className="font-semibold">{p.name}</span>
              <select aria-label={p.name} className={selectClass} value={p.role} onChange={e => run(api(`/api/admin/users/${user.id}/programs`, { method: 'PUT', json: { programId: p.id, role: e.target.value } }))}>
                <option value="authorized_doctor">{roleLabel('authorized_doctor')}</option>
                <option value="department_head">{roleLabel('department_head')}</option>
              </select>
              <button onClick={() => unassign(p.id)} className="font-bold text-red-600 hover:underline">
                {t('إزالة', 'Remove')}
              </button>
            </div>
          ))}
          {available.length > 0 && (
            <div className="flex flex-wrap items-center gap-1 pt-1">
              <select value={programId} onChange={(e) => setProgramId(e.target.value)} className={selectClass}>
                <option value="">{t('إضافة برنامج…', 'Add program…')}</option>
                {available.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.department} — {p.name}
                  </option>
                ))}
              </select>
              {programId && (
                <>
                  <select value={role} onChange={(e) => setRole(e.target.value as ProgramRole)} className={selectClass}>
                    <option value="authorized_doctor">{roleLabel('authorized_doctor')}</option>
                    <option value="department_head">{roleLabel('department_head')}</option>
                  </select>
                  <button onClick={assign} className="rounded-lg bg-blue-600 px-2 py-1 text-xs font-bold text-white">
                    {t('إضافة', 'Add')}
                  </button>
                </>
              )}
            </div>
          )}
          {error && <div className="text-xs font-bold text-red-600">{error}</div>}
        </div>
      </td>
      <td className="py-3 text-end">
        <button
          disabled={self}
          onClick={() => update({ isActive: !user.isActive })}
          className={`rounded-lg px-2.5 py-1 text-xs font-bold disabled:opacity-40 ${
            user.isActive ? 'border border-red-300 text-red-600' : 'bg-emerald-600 text-white'
          }`}
        >
          {user.isActive ? t('تعطيل', 'Disable') : t('تفعيل', 'Enable')}
        </button>
      </td>
    </tr>
  );
}

function Admin() {
  const { t, me, isAdmin } = useApp();
  const [query, setQuery] = useState('');
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    api<{ users: AdminUser[] }>('/api/admin/users')
      .then(({ users }) => setUsers(users))
      .catch((e) => setError(e.message));
  }, []);

  useEffect(() => {
    if (!isAdmin) return;
    load();
    api<{ programs: Program[] }>('/api/programs').then(({ programs }) => setPrograms(programs)).catch(e => setError(e.message));
  }, [isAdmin, load]);

  if (!me) return <p className="text-sm text-slate-500">{t('جاري التحميل…', 'Loading…')}</p>;
  if (!isAdmin) return <Notice>{t('هذه الصفحة لمدير النظام فقط.', 'This page is for system administrators only.')}</Notice>;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-black">{t('إدارة المستخدمين', 'User management')}</h1>
        <p className="text-sm text-slate-500">
          {t(
            'يؤكد المستخدم بريده عبر Auth0 ثم يسجّل الدخول بالبريد نفسه. لا تُرسل رسائل دعوة تلقائيًا.',
            'Users verify their email through Auth0 and sign in with the same address. No invitations are emailed automatically.'
          )}
        </p>
      </div>

      {error && <Notice>{error}</Notice>}

      <PrepareAccount programs={programs} reload={load} />
      <Card title={t('الحسابات والصلاحيات', 'Accounts and access')}>
        <div className="mb-4 flex flex-wrap gap-3">
          <input type="search" className={inputClass + ' max-w-md'} value={query} onChange={e => setQuery(e.target.value)} placeholder={t('بحث بالاسم أو البريد', 'Search name or email')} />
          <button className={buttonClass} onClick={async e => {
            const button = e.currentTarget;
            try {
              await navigator.clipboard.writeText(location.origin + '/auth/login?screen_hint=signup');
              button.textContent = t('تم النسخ', 'Copied');
            } catch { setError(t('تعذر النسخ. شارك رابط الصفحة الرئيسية.', 'Copy failed. Share the home page.')); }
          }}>{t('نسخ رابط التفعيل', 'Copy activation link')}</button>
        </div>
        {users === null ? (
          <p className="text-sm text-slate-500">{t('جاري التحميل…', 'Loading…')}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs text-slate-500">
                <tr className="border-b border-slate-200 dark:border-slate-800">
                  <th className="py-2 text-start">{t('المستخدم', 'User')}</th>
                  <th className="py-2 text-start">{t('الصلاحية', 'Role')}</th>
                  <th className="py-2 text-start">{t('البرامج الأكاديمية', 'Academic programs')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {users.filter(u => (u.name + ' ' + u.email).toLowerCase().includes(query.trim().toLowerCase())).map((user) => (
                  <UserRow key={user.id} user={user} programs={programs} me={me.user.id} onChange={load} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

export default function AdminPage() {
  return (
    <AppShell>
      <Admin />
    </AppShell>
  );
}
