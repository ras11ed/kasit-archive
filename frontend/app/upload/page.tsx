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
            'بعد استخراج النص، راجعه وصحّحه ثم اضغط «اعتماد وأرشفة». يمكنك اعتماد مستنداتك بنفسك.',
            'After extraction, check and correct the text, then choose Approve and archive. You can approve your own uploads.'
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
