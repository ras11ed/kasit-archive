'use client';

import { useEffect, useState } from 'react';


import { useApp } from '@/components/AppShell';
import { api, buttonClass, formatBytes, inputClass, Notice } from '@/components/ui';

interface Program {
  id: string;
  name: string;
  department: string;
  departmentId: string;
  departmentName: string;
  canUpload: boolean;
}

export const departmentNames: Record<string, string> = {
  CS: 'علم الحاسوب',
  CIS: 'نظم المعلومات الحاسوبية',
  IT: 'تكنولوجيا المعلومات',
  AI: 'الذكاء الاصطناعي',
};

const ACCEPT = '.pdf,.docx,.xlsx,.csv,.png,.jpg,.jpeg,.webp,.tif,.tiff,.bmp,.gif';
const MAX_BYTES = 30 * 1024 * 1024;

export default function UploadForm({ initialFile, onUploaded, onBusy, initialFolder }: {
  initialFolder?: string;
  initialFile?: File;
  onUploaded: (id: string, name: string, destination: string) => void;
  onBusy?: (busy: boolean) => void;
}) {
  const { t } = useApp();
  const [programs, setPrograms] = useState<Program[] | null>(null);
  const [departmentId, setDepartmentId] = useState('');
  const [programId, setProgramId] = useState('');
  const [file, setFile] = useState<File | null>(initialFile ?? null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api<{ programs: Program[] }>('/api/programs')
      .then(({ programs }) => {
        setPrograms(programs);
        const target = programs.find(p => p.canUpload && (p.id === initialFolder || p.departmentId === initialFolder));
        if (!target) return;
        setDepartmentId(target.departmentId);
        if (target.id === initialFolder) setProgramId(target.id);
        else if (programs.every(p => p.departmentId !== initialFolder || p.canUpload)) setProgramId('all');
      })
      .catch((e) => setError(e.message));
  }, [initialFolder]);

  const departments = [...new Map(programs?.map(p => [p.departmentId, p])).values()];
  const allDepartments = departmentId === 'all';
  const allLabel = t('جميع الأقسام', 'All departments');
  const canUploadToAll = !!programs?.length && programs.every(p => p.canUpload);
  const choices = programs?.filter(p => allDepartments || p.departmentId === departmentId) ?? [];
  const whole = allDepartments || programId === 'all';
  const allowed = whole
    ? choices.length > 0 && choices.every(p => p.canUpload)
    : choices.some(p => p.id === programId && p.canUpload);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (uploading || !file || !allowed) return;
    if (file.size > MAX_BYTES) return setError(t('الحد الأقصى لحجم الملف 30 ميغابايت.', 'Maximum file size is 30 MB.'));

    if (!file.size || !ACCEPT.split(',').some(ext => file.name.toLowerCase().endsWith(ext))) {
      return setError(t('اختر ملفًا غير فارغ بصيغة مدعومة.', 'Choose a non-empty file in a supported format.'));
    }
    onBusy?.(true);
    setUploading(true);
    setError('');

    const form = new FormData();
    form.append('file', file);
    if (whole) form.append('departmentId', departmentId);
    else form.append('programId', programId);

    try {
      const { document } = await api<{ document: { id: string } }>('/api/documents/upload', { method: 'POST', body: form });
      const destination = allDepartments ? allLabel : whole
        ? choices[0].department + ' · ' + t('القسم كاملًا', 'Entire department')
        : choices.find(p => p.id === programId)!.name;
      onUploaded(document.id, file.name, destination);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      onBusy?.(false);
      setUploading(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      {error && <Notice>{error}</Notice>}

      <label className="block">
        <span className="mb-1 block text-xs font-bold text-slate-500">{t('القسم الأكاديمي', 'Department')}</span>
        <select className={inputClass} required disabled={!departments.length || uploading}
          value={departmentId} onChange={e => {
            setDepartmentId(e.target.value);
            setProgramId('');
            setError('');
          }}>
          <option value="">{programs === null ? t('جاري التحميل…', 'Loading…') : t('اختر القسم', 'Select a department')}</option>
          <option value="all" disabled={!canUploadToAll}>{allLabel}</option>
          {departments.map(d => (
            <option key={d.departmentId} value={d.departmentId}>
              {t(departmentNames[d.department] ?? d.departmentName, d.departmentName)} ({d.department})
            </option>
          ))}
        </select>
      </label>

      {allDepartments ? (
        <Notice tone="info">
          {t(
            `سيُحفظ الملف مرة واحدة ويُتاح لجميع البرامج النشطة وقت الرفع (عدد الأقسام ${departments.length}، عدد البرامج ${choices.length}).`,
            `One shared file will be available to all ${choices.length} active programs across ${departments.length} departments at upload time.`
          )}
        </Notice>
      ) : (
      <label className="block">
        <span className="mb-1 block text-xs font-bold text-slate-500">{t('حفظ المستند ضمن', 'Save document to')}</span>
        <select className={inputClass} required disabled={!departmentId || uploading}
          value={programId} onChange={e => setProgramId(e.target.value)}>
          <option value="">{t('اختر القسم كاملًا أو تخصصًا محددًا', 'Choose the whole department or a program')}</option>
          <option value="all" disabled={!choices.every(p => p.canUpload)}>
            {t('القسم كاملًا', 'Entire department')} ({choices.length})
          </option>
          <optgroup label={t('تخصص محدد', 'Specific program')}>
            {choices.map(p => (
              <option key={p.id} value={p.id} disabled={!p.canUpload}>{p.name}</option>
            ))}
          </optgroup>
        </select>
      </label>
      )}
      {whole && !allDepartments && (
        <Notice tone="info">
          {t('سيُتاح الملف لجميع تخصصات القسم النشطة وقت الرفع.', 'All currently active programs in this department will have access.')}
        </Notice>
      )}
      {programs && (!departmentId && !canUploadToAll || choices.some(p => !p.canUpload)) && (
        <Notice tone="info">
          {t('لرفع الملفات إلى الخيارات المعطّلة، تواصل مع مدير النظام لتفعيل الصلاحيات.', 'Contact your administrator for access to disabled destinations.')}
        </Notice>
      )}

      <label className="block">
        <span className="mb-1 block text-xs font-bold text-slate-500">
          {t('الملف (PDF، Word، Excel، CSV، صور — حتى 30 ميغابايت)', 'File (PDF, Word, Excel, CSV, images — up to 30 MB)')}
        </span>
        <input
          type="file"
          disabled={uploading}
          accept={ACCEPT}
          required={!file}
          onChange={(e) => {
            setFile(e.target.files?.[0] ?? null);
            setError('');
          }}
          className={file ? 'peer sr-only' : `${inputClass} file:me-3 file:rounded-md file:border-0 file:bg-blue-50 file:px-3 file:py-1 file:font-bold file:text-blue-700`}
        />
        {file && (
          <span className="flex cursor-pointer items-center gap-3 rounded-xl border border-blue-200 p-3 text-sm peer-focus-visible:ring-2">
            <bdi className="min-w-0 flex-1 truncate">{file.name}</bdi>
            <bdi className="text-xs text-slate-500">{formatBytes(file.size)}</bdi>
            <span className="font-bold text-blue-600">{t('تغيير', 'Change')}</span>
          </span>
        )}
      </label>

      <button type="submit" disabled={!file || !allowed || uploading} className={`${buttonClass} w-full`}>
        {uploading ? t('جاري الرفع…', 'Uploading…') : t('رفع وبدء الاستخراج', 'Upload and extract')}
      </button>
    </form>
  );
}
