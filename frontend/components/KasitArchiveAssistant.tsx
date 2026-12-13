'use client';

import React, { useEffect, useState } from 'react';
import Swal from 'sweetalert2';

export interface AssistantDocContext {
  id?: string;
  name?: string;
  status?: string;
  confidence?: number;
  extractedText?: string;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
}

interface KasitArchiveAssistantProps {
  lang?: 'ar' | 'en';
  theme?: 'dark' | 'light';
  docContext?: AssistantDocContext | null;
  apiEndpoint?: string;
  onInsertText?: (text: string) => void;
}

export default function KasitArchiveAssistant({
  lang = 'ar',
  theme = 'light',
  docContext = null,
  apiEndpoint = '/api/ai/chat',
  onInsertText,
}: KasitArchiveAssistantProps) {
  const isRtl = lang === 'ar';
  const isDark = theme === 'dark';

  const [isOpen, setIsOpen] = useState(false);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome-msg',
      role: 'assistant',
      content: isRtl
        ? 'أهلاً بك في فِكر (Fikr)، مساعد أرشفة KASIT الذكي. يمكنني مساعدتك في تلخيص المستند، تدقيق نصوص الـ OCR، أو استخراج النقاط الأساسية.'
        : 'Welcome to Fikr, the KASIT Archive AI Assistant. I can help summarize documents, proofread OCR text, or extract key points.',
      timestamp: '',
    },
  ]);

  useEffect(() => {
    const currentTime = new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
    setMessages((prev) =>
      prev.map((msg) =>
        msg.id === 'welcome-msg' && !msg.timestamp
          ? { ...msg, timestamp: currentTime }
          : msg
      )
    );
  }, []);

  const quickPrompts = isRtl
    ? [
        'لخّص هذا المستند في نقاط واضحة',
        'دقّق النص المستخرج لغوياً وإملائياً',
        'استخرج القرارات والتواريخ المهمة',
      ]
    : [
        'Summarize this document in clear points',
        'Proofread the extracted OCR text',
        'Extract key decisions and dates',
      ];

  const palette = {
    panelBg: isDark ? '#151e32' : '#ffffff',
    headerBg: isDark ? '#0f172a' : '#f8fafc',
    msgAssistantBg: isDark ? '#1e293b' : '#f1f5f9',
    msgUserBg: '#047857',
    border: isDark ? '1px solid #26354d' : '1px solid #e2e8f0',
    textPrimary: isDark ? '#f8fafc' : '#0f172a',
    textSecondary: isDark ? '#94a3b8' : '#475569',
    inputBg: isDark ? '#0b0f19' : '#ffffff',
    accent: '#047857',
  };

  const buildPreviewReply = (promptText: string) => {
    const docName = docContext?.name || (isRtl ? 'المستند الحالي' : 'current document');
    const hasText = Boolean(docContext?.extractedText?.trim());

    if (isRtl) {
      if (!hasText) {
        return `بخصوص (${docName}): هذا رد تجريبي من فِكر لعرض شكل المحادثة. عند ربط نموذج الذكاء الاصطناعي سيتم تحليل المستند مباشرة.`;
      }
      return `معاينة تحليل من فِكر (${docName}):\n• تم استلام النص المستخرج (نسبة الثقة: ${docContext?.confidence ?? 80}%).\n• هذا رد تجريبي جاهز للشكل قبل ربط خدمة الـ AI الفعلية.\n• سؤالك: "${promptText}"`;
    }

    if (!hasText) {
      return `Regarding (${docName}): sample Fikr UI preview response. Live AI analysis will appear once connected.`;
    }
    return `Fikr preview analysis for (${docName}):\n• OCR text context detected (confidence: ${docContext?.confidence ?? 80}%).\n• Sample UI response ready before live AI connection.\n• Prompt: "${promptText}"`;
  };

  const sendMessage = async (customText?: string) => {
    const textToSend = (customText ?? input).trim();
    if (!textToSend || isLoading) return;

    const nowTime = new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: textToSend,
      timestamp: nowTime,
    };

    const nextMessages = [...messages, userMsg];
    setMessages(nextMessages);
    if (!customText) setInput('');
    setIsLoading(true);

    try {
      const response = await fetch(apiEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: textToSend,
          document: docContext || null,
          history: nextMessages.slice(-8),
        }),
      });

      let replyText = '';
      if (response.ok) {
        const data = await response.json();
        replyText = data?.reply || data?.answer || data?.message || data?.response || '';
      }

      if (!replyText) {
        replyText = buildPreviewReply(textToSend);
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now() + 1}`,
          role: 'assistant',
          content: replyText,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: `a-err-${Date.now() + 1}`,
          role: 'assistant',
          content: buildPreviewReply(textToSend),
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
    } finally {
      setIsLoading(false);
    }
  };

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      Swal.fire({
        icon: 'success',
        title: isRtl ? 'تم النسخ' : 'Copied',
        timer: 1000,
        showConfirmButton: false,
      });
    } catch {
      // تجاهل
    }
  };

  return (
    <div
      dir={isRtl ? 'rtl' : 'ltr'}
      style={{
        position: 'fixed',
        bottom: '22px',
        left: isRtl ? '78px' : 'auto',
        right: isRtl ? 'auto' : '22px',
        zIndex: 9999,
        fontFamily: isRtl ? "'Cairo', sans-serif" : "'Plus Jakarta Sans', sans-serif",
      }}
    >
      {isOpen && (
        <div
          style={{
            width: '370px',
            maxWidth: 'calc(100vw - 32px)',
            height: '520px',
            maxHeight: 'calc(100vh - 110px)',
            backgroundColor: palette.panelBg,
            color: palette.textPrimary,
            border: palette.border,
            borderRadius: '18px',
            boxShadow: '0 18px 45px rgba(0, 0, 0, 0.22)',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            marginBottom: '12px',
          }}
        >
          <div
            style={{
              padding: '14px 16px',
              backgroundColor: palette.headerBg,
              borderBottom: palette.border,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '10px',
            }}
          >
            <div>
              <div style={{ fontSize: '14px', fontWeight: 900 }}>
                {isRtl ? 'فِكر | Fikr' : 'Fikr | فِكر'}
              </div>
              <div style={{ fontSize: '11px', color: palette.accent, fontWeight: 700 }}>
                {docContext?.name
                  ? isRtl
                    ? `مرتبط بـ: ${docContext.name}`
                    : `Context: ${docContext.name}`
                  : isRtl
                  ? 'مساعد الأرشفة والمراجعة'
                  : 'Archive & Review Helper'}
              </div>
            </div>

            <button
              type="button"
              onClick={() => setIsOpen(false)}
              style={{
                width: '30px',
                height: '30px',
                borderRadius: '8px',
                border: palette.border,
                backgroundColor: 'transparent',
                color: palette.textPrimary,
                fontSize: '15px',
                fontWeight: 800,
                cursor: 'pointer',
              }}
            >
              ✕
            </button>
          </div>

          <div
            style={{
              padding: '10px 14px',
              borderBottom: palette.border,
              display: 'flex',
              gap: '6px',
              flexWrap: 'wrap',
              backgroundColor: palette.panelBg,
            }}
          >
            {quickPrompts.map((q) => (
              <button
                key={q}
                type="button"
                disabled={isLoading}
                onClick={() => sendMessage(q)}
                style={{
                  padding: '5px 10px',
                  borderRadius: '999px',
                  border: palette.border,
                  backgroundColor: palette.msgAssistantBg,
                  color: palette.textPrimary,
                  fontSize: '11px',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                {q}
              </button>
            ))}
          </div>

          <div
            style={{
              flex: 1,
              padding: '14px',
              overflowY: 'auto',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
            }}
          >
            {messages.map((msg) => {
              const isUser = msg.role === 'user';
              return (
                <div
                  key={msg.id}
                  style={{
                    alignSelf: isUser ? 'flex-start' : 'flex-end',
                    maxWidth: '86%',
                    backgroundColor: isUser ? palette.msgUserBg : palette.msgAssistantBg,
                    color: isUser ? '#ffffff' : palette.textPrimary,
                    padding: '10px 12px',
                    borderRadius: '14px',
                    border: isUser ? 'none' : palette.border,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '6px',
                  }}
                >
                  <div
                    style={{
                      fontSize: '12.5px',
                      lineHeight: 1.65,
                      whiteSpace: 'pre-line',
                      fontWeight: 600,
                    }}
                  >
                    {msg.content}
                  </div>

                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: '8px',
                      fontSize: '10px',
                      opacity: 0.8,
                    }}
                  >
                    <span>{msg.timestamp}</span>
                    {!isUser && (
                      <div style={{ display: 'flex', gap: '8px' }}>
                        <button
                          type="button"
                          onClick={() => handleCopy(msg.content)}
                          style={{
                            border: 'none',
                            background: 'transparent',
                            color: 'inherit',
                            fontSize: '10.5px',
                            fontWeight: 800,
                            cursor: 'pointer',
                            padding: 0,
                          }}
                        >
                          {isRtl ? 'نسخ' : 'Copy'}
                        </button>
                        {onInsertText && (
                          <button
                            type="button"
                            onClick={() => onInsertText(msg.content)}
                            style={{
                              border: 'none',
                              background: 'transparent',
                              color: palette.accent,
                              fontSize: '10.5px',
                              fontWeight: 800,
                              cursor: 'pointer',
                              padding: 0,
                            }}
                          >
                            {isRtl ? 'إدراج' : 'Insert'}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}

            {isLoading && (
              <div
                style={{
                  alignSelf: 'flex-end',
                  padding: '8px 12px',
                  borderRadius: '12px',
                  backgroundColor: palette.msgAssistantBg,
                  color: palette.textSecondary,
                  fontSize: '12px',
                  fontWeight: 700,
                }}
              >
                {isRtl ? 'فِكر يفكر...' : 'Fikr is thinking...'}
              </div>
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendMessage();
            }}
            style={{
              padding: '10px 12px',
              borderTop: palette.border,
              backgroundColor: palette.headerBg,
              display: 'flex',
              gap: '8px',
              alignItems: 'center',
            }}
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={
                isRtl ? 'اسأل فِكر عن المستند أو النص...' : 'Ask Fikr about the document...'
              }
              style={{
                flex: 1,
                padding: '9px 12px',
                borderRadius: '10px',
                border: palette.border,
                backgroundColor: palette.inputBg,
                color: palette.textPrimary,
                fontSize: '12.5px',
                outline: 'none',
              }}
            />
            <button
              type="submit"
              disabled={isLoading || !input.trim()}
              style={{
                padding: '9px 14px',
                borderRadius: '10px',
                border: 'none',
                backgroundColor:
                  isLoading || !input.trim() ? '#94a3b8' : palette.accent,
                color: '#ffffff',
                fontSize: '12px',
                fontWeight: 800,
                cursor: isLoading || !input.trim() ? 'not-allowed' : 'pointer',
              }}
            >
              {isRtl ? 'إرسال' : 'Send'}
            </button>
          </form>
        </div>
      )}

      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        style={{
          padding: '12px 18px',
          borderRadius: '999px',
          border: 'none',
          backgroundColor: palette.accent,
          color: '#ffffff',
          fontSize: '13px',
          fontWeight: 800,
          cursor: 'pointer',
          boxShadow: '0 10px 25px rgba(4, 120, 87, 0.35)',
          display: 'inline-flex',
          alignItems: 'center',
          gap: '8px',
        }}
      >
        <span>✦</span>
        <span>{isRtl ? 'فِكر' : 'Fikr'}</span>
      </button>
    </div>
  );
}