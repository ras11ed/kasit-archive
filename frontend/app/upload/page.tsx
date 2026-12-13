'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';

import AppShell, { useApp } from '@/components/AppShell';
import { api, buttonClass, Card, formatBytes, inputClass, Notice } from '@/components/ui';

interface Program {
  id: string;
  name: string;
  department: string;
}

const ACCEPT = '.pdf,.docx,.xlsx,.csv,.png,.jpg,.jpeg,.webp,.tif,.tiff,.bmp,.gif';
const MAX_BYTES = 30 * 1024 * 1024;

function Upload() {
  const { t } = useApp();
  const router = useRouter();
  const [programs, setPrograms] = useState<Program[] | null>(null);
  const [programId, setProgramId] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api<{ programs: Program[] }>('/api/programs')
      .then(({ programs }) => {
        setPrograms(programs);
        if (programs.length === 1) setProgramId(programs[0].id);
      })
      .catch((e) => setError(e.message));
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file || !programId) return;
    if (file.size > MAX_BYTES) return setError(t('الحد الأقصى لحجم الملف 30 ميغابايت.', 'Maximum file size is 30 MB.'));

    setUploading(true);
    setError('');

    const form = new FormData();
    form.append('file', file);
    form.append('programId', programId);

    try {
      const { document } = await api<{ document: { id: string } }>('/api/documents/upload', { method: 'POST', body: form });
      router.push(`/document?docId=${document.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setUploading(false);
    }
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-black">{t('رفع مستند', 'Upload document')}</h1>
        <p className="text-sm text-slate-500">
          {t(
            'يُستخرج نص المستند تلقائياً، ثم يُراجَع ويُعتمد قبل إضافته إلى الأرشيف القابل للبحث.',
            'The text is extracted automatically, then reviewed and approved before it joins the searchable archive.'
          )}
        </p>
      </div>

      <Card>
        <form onSubmit={submit} className="space-y-4">
          {error && <Notice>{error}</Notice>}

          {programs?.length === 0 && (
            <Notice tone="info">
              {t('لم يتم إسنادك إلى أي برنامج أكاديمي — تواصل مع مدير النظام.', 'You are not assigned to an academic program — contact the administrator.')}
            </Notice>
          )}

          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-500">{t('البرنامج الأكاديمي', 'Academic program')}</span>
            <select value={programId} onChange={(e) => setProgramId(e.target.value)} required className={inputClass} disabled={!programs?.length}>
              <option value="">{programs === null ? t('جاري التحميل…', 'Loading…') : t('اختر البرنامج', 'Select a program')}</option>
              {programs?.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.department} — {p.name}
                </option>
              ))}
            </select>
          </label>

          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-500">
              {t('الملف (PDF، Word، Excel، CSV، صور — حتى 30 ميغابايت)', 'File (PDF, Word, Excel, CSV, images — up to 30 MB)')}
            </span>
            <input
              type="file"
              accept={ACCEPT}
              required
              onChange={(e) => {
                setFile(e.target.files?.[0] ?? null);
                setError('');
              }}
              className={`${inputClass} file:me-3 file:rounded-md file:border-0 file:bg-blue-50 file:px-3 file:py-1 file:font-bold file:text-blue-700`}
            />
            {file && <span className="mt-1 block text-xs text-slate-500">{formatBytes(file.size)}</span>}
          </label>

          <button type="submit" disabled={!file || !programId || uploading} className={`${buttonClass} w-full`}>
            {uploading ? t('جاري الرفع…', 'Uploading…') : t('رفع وبدء الاستخراج', 'Upload and extract')}
          </button>
        </form>
      </Card>
    </div>
  );
}

export default function UploadPage() {
  return (
    <AppShell>
      <Upload />
    </AppShell>
  );
}
