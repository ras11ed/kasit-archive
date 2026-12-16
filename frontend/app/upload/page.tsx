'use client';

import UploadForm from '@/components/UploadForm';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';

import AppShell, { useApp } from '@/components/AppShell';
import { Card } from '@/components/ui';

function Upload() {
  const { t } = useApp();
  const router = useRouter();
  const folder = useSearchParams().get('folder') ?? undefined;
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
        <UploadForm key={folder} initialFolder={folder} onUploaded={id => router.push(`/document?docId=${id}`)} />
      </Card>
    </div>
  );
}

export default function UploadPage() {
  return (
    <AppShell>
      <Suspense><Upload /></Suspense>
    </AppShell>
  );
}
