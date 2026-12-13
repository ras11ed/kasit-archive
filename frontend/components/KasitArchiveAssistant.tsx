'use client';

import { useEffect, useRef, useState } from 'react';

import { useApp } from './AppShell';
import RichContent from './RichContent';
import { api } from './ui';

interface Source {
  reference: number;
  documentId: string;
  fileName: string;
  location: string;
}

interface Message {
  role: 'user' | 'assistant';
  content: string;
  sources?: Source[];
  error?: boolean;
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

// "Fikr": answers questions from indexed archive documents (RAG), with citations.
export default function KasitArchiveAssistant({ document }: { document: { id: string; name: string } | null }) {
  const { t } = useApp();
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [messages, loading]);

  const send = async () => {
    const message = input.trim();
    if (!message || loading) return;

    // Previous successful exchanges, for follow-up questions.
    const history = messages.flatMap((m, i) => {
      const reply = messages[i + 1];
      return m.role === 'user' && reply?.role === 'assistant' && !reply.error
        ? [{ question: m.content, answer: reply.content }]
        : [];
    });

    setMessages((prev) => [...prev, { role: 'user', content: message }]);
    setInput('');
    setLoading(true);

    try {
      const data = await api<{ reply: string; sources: Source[] }>('/api/ai/chat', {
        method: 'POST',
        json: { message, documentId: document?.id, history: history.slice(-3) },
      });
      setMessages((prev) => [...prev, { role: 'assistant', content: data.reply, sources: data.sources }]);
    } catch (error) {
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', content: error instanceof Error ? error.message : String(error), error: true },
      ]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed bottom-5 end-5 z-50">
      {open && (
        <div className="mb-3 flex h-[520px] w-[380px] max-w-[calc(100vw-2.5rem)] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
          <div className="border-b border-slate-200 px-4 py-3 dark:border-slate-800">
            <div className="text-sm font-extrabold">{t('فِكر — مساعد الأرشيف', 'Fikr — Archive Assistant')}</div>
            <div className="truncate text-xs text-slate-500">
              {document ? t(`يبحث في: ${document.name}`, `Searching: ${document.name}`) : t('يبحث في جميع المستندات المؤرشفة المتاحة لك', 'Searching all archived documents you can access')}
            </div>
          </div>

          <div className="flex-1 space-y-3 overflow-y-auto p-4 text-sm">
            {messages.length === 0 && (
              <p className="text-slate-500">
                {t('اسأل عن محتوى المستندات المؤرشفة، وستصلك إجابة مع المراجع.', 'Ask about archived documents; answers include their sources.')}
              </p>
            )}
            {messages.map((m, i) => (
              <div key={i} className={m.role === 'user' ? 'flex justify-end' : ''}>
                <div
                  className={`max-w-[85%] rounded-xl px-3 py-2 ${m.role === 'user' || m.error ? 'whitespace-pre-wrap' : ''} ${
                    m.role === 'user'
                      ? 'bg-blue-600 text-white'
                      : m.error
                        ? 'bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300'
                        : 'bg-slate-100 dark:bg-slate-800'
                  }`}
                >
                  {m.role === 'assistant' && !m.error ? <RichContent content={m.content} format="markdown" /> : m.content}
                  {!!m.sources?.length && (
                    <ul className="mt-2 space-y-0.5 border-t border-slate-300 pt-2 text-xs text-slate-600 dark:border-slate-700 dark:text-slate-400">
                      {groupSources(m.sources).map((s) => (
                        <li key={s.key}>
                          [{s.references.join('، ')}]{' '}
                          <a href={`/document?docId=${s.documentId}`} className="underline">
                            {s.fileName}
                          </a>{' '}
                          · {s.location}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            ))}
            {loading && <div className="text-slate-500">{t('جاري البحث…', 'Searching…')}</div>}
            <div ref={endRef} />
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              send();
            }}
            className="flex gap-2 border-t border-slate-200 p-3 dark:border-slate-800"
          >
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              maxLength={3000}
              placeholder={t('اكتب سؤالك…', 'Ask a question…')}
              className="flex-1 rounded-lg border border-slate-300 bg-transparent px-3 py-2 text-sm outline-none focus:border-blue-600 dark:border-slate-700"
            />
            <button disabled={loading || !input.trim()} className="rounded-lg bg-blue-600 px-4 text-sm font-bold text-white disabled:opacity-50">
              {t('إرسال', 'Send')}
            </button>
          </form>
        </div>
      )}

      <button
        onClick={() => setOpen((v) => !v)}
        className="ms-auto block rounded-full bg-blue-600 px-5 py-3 text-sm font-extrabold text-white shadow-lg hover:bg-blue-700"
      >
        {open ? t('إغلاق', 'Close') : t('فِكر', 'Fikr')}
      </button>
    </div>
  );
}
