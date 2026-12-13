'use client';

import { useCallback, useEffect, useState } from 'react';

import AppShell, { useApp } from '@/components/AppShell';
import { api, Card, formatDate, Notice } from '@/components/ui';

type ProgramRole = 'department_head' | 'authorized_doctor';

interface AdminUser {
  id: string;
  name: string;
  email: string;
  globalRole: 'system_admin' | 'user';
  isActive: boolean;
  createdAt: string;
  programs: { id: string; name: string; role: ProgramRole }[];
}

interface Program {
  id: string;
  name: string;
  department: string;
}

const selectClass = 'rounded-lg border border-slate-300 bg-transparent px-2 py-1 text-xs font-bold dark:border-slate-700 dark:bg-slate-900';

function UserRow({ user, programs, me, onChange }: { user: AdminUser; programs: Program[]; me: string; onChange: () => void }) {
  const { t, lang } = useApp();
  const [programId, setProgramId] = useState('');
  const [role, setRole] = useState<ProgramRole>('authorized_doctor');
  const [error, setError] = useState('');

  const roleLabel = (r: ProgramRole) => (r === 'department_head' ? t('رئيس قسم', 'Department head') : t('عضو مخوّل', 'Authorized member'));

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
        <div className="text-xs text-slate-400">{formatDate(user.createdAt, lang)}</div>
      </td>
      <td className="py-3">
        <select value={user.globalRole} disabled={self} onChange={(e) => update({ globalRole: e.target.value })} className={selectClass}>
          <option value="user">{t('مستخدم', 'User')}</option>
          <option value="system_admin">{t('مدير النظام', 'System admin')}</option>
        </select>
      </td>
      <td className="py-3">
        <div className="space-y-1">
          {user.programs.map((p) => (
            <div key={p.id} className="flex items-center gap-2 text-xs">
              <span className="font-semibold">{p.name}</span>
              <span className="text-slate-500">· {roleLabel(p.role)}</span>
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
    api<{ programs: Program[] }>('/api/programs').then(({ programs }) => setPrograms(programs));
  }, [isAdmin, load]);

  if (!me) return <p className="text-sm text-slate-500">{t('جاري التحميل…', 'Loading…')}</p>;
  if (!isAdmin) return <Notice>{t('هذه الصفحة لمدير النظام فقط.', 'This page is for system administrators only.')}</Notice>;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-black">{t('إدارة المستخدمين', 'User management')}</h1>
        <p className="text-sm text-slate-500">
          {t(
            'يُنشأ الحساب عند أول تسجيل دخول. أسند المستخدمين إلى البرامج ليتمكنوا من رفع مستنداتها ومراجعتها.',
            'Accounts are created on first login. Assign users to programs so they can upload and review their documents.'
          )}
        </p>
      </div>

      {error && <Notice>{error}</Notice>}

      <Card>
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
                {users.map((user) => (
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
