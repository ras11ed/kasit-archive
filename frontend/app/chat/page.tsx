import { Suspense } from 'react';
import AppShell from '@/components/AppShell';
import KasitArchiveAssistant from '@/components/KasitArchiveAssistant';

export const metadata = { title: 'فِكر | KASIT Archive' };

export default function ChatPage() {
  return (
    <AppShell>
      <Suspense>
        <KasitArchiveAssistant />
      </Suspense>
    </AppShell>
  );
}
