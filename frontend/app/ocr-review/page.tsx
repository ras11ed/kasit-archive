'use client';

import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import Swal from 'sweetalert2';
import KasitArchiveAssistant from '@/components/KasitArchiveAssistant';

interface SavedDocument {
  id: string;
  name: string;
  status: 'بانتظار المراجعة' | 'جاهز للتسليم';
  confidence: number;
  extractedText: string;
  imageUrl?: string;
}

const INITIAL_DOCS: SavedDocument[] = [
  {
    id: '1',
    name: 'قرار_2020.pdf',
    status: 'بانتظار المراجعة',
    confidence: 76,
    extractedText:
      'قرار مجلس كلية تكنولوجيا المعلومات رقم (14/2020)\nبشأن اعتماد خطة المساقات الاختيارية لطلبة البكالوريوس\nاعتباراً من الفصل الدراسي الأول 2020/2021.',
  },
  {
    id: '2',
    name: 'أعداد_طلبة_الكلية_2025.pdf',
    status: 'جاهز للتسليم',
    confidence: 96,
    extractedText:
      'تقرير إحصائي بأعداد الطلبة المسجلين في كلية الملك عبد الله الثاني لتكنولوجيا المعلومات\nللعام الجامعي 2025/2026 حسب التخصص والمرحلة الدراسية.',
  },
];

function OcrReviewContent() {
  const searchParams = useSearchParams();
  const docIdFromUrl = searchParams.get('docId');

  const [documents, setDocuments] = useState<SavedDocument[]>(INITIAL_DOCS);
  const [selectedDoc, setSelectedDoc] = useState<SavedDocument | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [confidenceThreshold, setConfidenceThreshold] = useState<number>(80);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editedText, setEditedText] = useState('');
  const [reviewerName, setReviewerName] = useState('');

  useEffect(() => {
    try {
      const savedUserRaw =
        localStorage.getItem('kasit_user') || sessionStorage.getItem('kasit_user');
      if (savedUserRaw) {
        const parsedUser = JSON.parse(savedUserRaw);
        const fullName =
          parsedUser?.name ||
          parsedUser?.fullName ||
          (parsedUser?.email ? String(parsedUser.email).split('@')[0] : '');
        if (fullName) {
          setReviewerName(fullName);
        }
      }
    } catch {
      // تجاهل أي خطأ في قراءة بيانات المستخدم
    }
  }, []);

  useEffect(() => {
    if (!docIdFromUrl) return;

    const matched = documents.find((d) => String(d.id) === String(docIdFromUrl));
    if (matched) {
      setSelectedDoc(matched);
      setEditedText(matched.extractedText);
      setIsEditing(false);
      setStep(matched.status === 'جاهز للتسليم' ? 4 : 3);
    }
  }, [docIdFromUrl, documents]);

  useEffect(() => {
    if (docIdFromUrl) return;

    try {
      const rawPending = sessionStorage.getItem('pendingOcrDoc');
      if (!rawPending) return;

      const parsedPending = JSON.parse(rawPending);
      if (!parsedPending?.name) return;

      const pendingDoc: SavedDocument = {
        id: String(parsedPending.id || `uploaded-${Date.now()}`),
        name: String(parsedPending.name),
        status:
          parsedPending.status === 'جاهز للتسليم' ? 'جاهز للتسليم' : 'بانتظار المراجعة',
        confidence:
          typeof parsedPending.confidence === 'number' ? parsedPending.confidence : 78,
        extractedText:
          typeof parsedPending.extractedText === 'string'
            ? parsedPending.extractedText
            : `نص مستخرج للملف: ${parsedPending.name}\nيرجى مراجعة النص ومطابقته مع المستند الأصلي قبل الاعتماد.`,
        imageUrl:
          typeof parsedPending.imageUrl === 'string' ? parsedPending.imageUrl : undefined,
      };

      setDocuments((prev) => {
        const exists = prev.some(
          (d) => d.id === pendingDoc.id || d.name === pendingDoc.name
        );
        return exists ? prev : [pendingDoc, ...prev];
      });

      setSelectedDoc(pendingDoc);
      setEditedText(pendingDoc.extractedText);
      setIsEditing(false);
      setStep(3);
    } catch {
      // تجاهل أي خطأ في قراءة المستند المعلق
    }
  }, [docIdFromUrl]);

  const filteredDocs = documents.filter((doc) =>
    doc.name.toLowerCase().includes(searchQuery.trim().toLowerCase())
  );

  const handleSelectSavedDoc = (doc: SavedDocument) => {
    setSelectedDoc(doc);
    setEditedText(doc.extractedText);
    setIsEditing(false);
    setStep(doc.status === 'جاهز للتسليم' ? 4 : 3);
  };

  const handleNewDocClick = () => {
    setSelectedDoc(null);
    setEditedText('');
    setIsEditing(false);
    setStep(1);
    try {
      sessionStorage.removeItem('pendingOcrDoc');
    } catch {
      // تجاهل
    }
  };

  const handleFileUpload = (file?: File | null) => {
    const fileName = file?.name || `مستند_جديد_${documents.length + 1}.pdf`;
    const previewUrl = file ? URL.createObjectURL(file) : undefined;
    const newDoc: SavedDocument = {
      id: `doc-${Date.now()}`,
      name: fileName,
      status: 'بانتظار المراجعة',
      confidence: 78,
      extractedText: `محتوى مستخرج آلياً للملف (${fileName}).\nيرجى تدقيق الكلمات والرموز ومقارنتها مع الأصل قبل الاعتماد.`,
      imageUrl: previewUrl,
    };

    try {
      sessionStorage.setItem('pendingOcrDoc', JSON.stringify(newDoc));
    } catch {
      // تجاهل
    }

    setDocuments((prev) => [newDoc, ...prev]);
    setSelectedDoc(newDoc);
    setEditedText(newDoc.extractedText);
    setIsEditing(false);
    setStep(2);
  };

  const handleStartProcessing = () => {
    if (!selectedDoc) return;
    setIsProcessing(true);
    setTimeout(() => {
      setIsProcessing(false);
      setStep(3);
    }, 900);
  };

  const handleSaveEdit = () => {
    if (!selectedDoc) return;
    const updatedDoc: SavedDocument = {
      ...selectedDoc,
      extractedText: editedText,
    };
    setSelectedDoc(updatedDoc);
    setDocuments((prev) =>
      prev.map((d) => (d.id === updatedDoc.id ? updatedDoc : d))
    );
    setIsEditing(false);

    Swal.fire({
      icon: 'success',
      title: 'تم حفظ التعديل',
      text: 'تم تحديث النص المستخرج بنجاح.',
      timer: 1300,
      showConfirmButton: false,
    });
  };

  const handleApproveDoc = () => {
    if (!selectedDoc) return;
    if (!reviewerName.trim()) {
      Swal.fire({
        icon: 'warning',
        title: 'اسم المراجع مطلوب',
        text: 'يرجى إدخال اسم المراجع قبل اعتماد المستند.',
        confirmButtonText: 'حسناً',
        confirmButtonColor: '#047857',
      });
      return;
    }

    const approvedDoc: SavedDocument = {
      ...selectedDoc,
      extractedText: editedText,
      status: 'جاهز للتسليم',
      confidence: Math.max(selectedDoc.confidence, confidenceThreshold),
    };

    setSelectedDoc(approvedDoc);
    setDocuments((prev) =>
      prev.map((d) => (d.id === approvedDoc.id ? approvedDoc : d))
    );
    setIsEditing(false);
    setStep(4);

    try {
      sessionStorage.removeItem('pendingOcrDoc');
    } catch {
      // تجاهل
    }

    Swal.fire({
      icon: 'success',
      title: 'تم اعتماد المستند',
      text: `تم اعتماد (${approvedDoc.name}) بواسطة ${reviewerName.trim()} وهو جاهز للتسليم.`,
      confirmButtonText: 'حسناً',
      confirmButtonColor: '#047857',
    });
  };

  const stepsList: { num: 1 | 2 | 3 | 4; label: string }[] = [
    { num: 1, label: 'رفع المستند' },
    { num: 2, label: 'استخراج المحتوى' },
    { num: 3, label: 'المراجعة والاعتماد' },
    { num: 4, label: 'تجهيز التسليم' },
  ];

  return (
    <div
      dir="rtl"
      style={{
        minHeight: '100vh',
        backgroundColor: '#f3f7f5',
        color: '#0f172a',
        fontFamily: "'Cairo', sans-serif",
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      <style jsx global>{`
        @import url('https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800;900&display=swap');
      `}</style>

      <div style={{ display: 'flex', flex: 1 }}>
        {/* القائمة الجانبية اليمنى: النتائج المحفوظة */}
        <aside
          style={{
            width: '280px',
            backgroundColor: '#162820',
            color: '#f8fafc',
            padding: '24px 18px',
            display: 'flex',
            flexDirection: 'column',
            gap: '16px',
            borderLeft: '1px solid #233c31',
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
            }}
          >
            <h2 style={{ margin: 0, fontSize: '16px', fontWeight: 800 }}>
              النتائج المحفوظة
            </h2>
            <Link
              href="/upload"
              style={{
                fontSize: '12px',
                color: '#6ee7b7',
                textDecoration: 'none',
                fontWeight: 700,
              }}
            >
              رفع ملف ←
            </Link>
          </div>

          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="ابحث باسم الملف..."
            style={{
              width: '100%',
              padding: '10px 12px',
              borderRadius: '10px',
              border: '1px solid #2f4e40',
              backgroundColor: '#1f362c',
              color: '#ffffff',
              fontSize: '13px',
              outline: 'none',
              boxSizing: 'border-box',
            }}
          />

          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {filteredDocs.map((doc) => {
              const isActive = selectedDoc?.id === doc.id;
              return (
                <button
                  key={doc.id}
                  type="button"
                  onClick={() => handleSelectSavedDoc(doc)}
                  style={{
                    textAlign: 'right',
                    padding: '12px',
                    borderRadius: '12px',
                    border: isActive
                      ? '1px solid #10b981'
                      : '1px solid rgba(255,255,255,0.08)',
                    backgroundColor: isActive ? '#224134' : '#1b3027',
                    color: '#ffffff',
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '6px',
                  }}
                >
                  <span style={{ fontSize: '13px', fontWeight: 800 }}>
                    {doc.name}
                  </span>
                  <span
                    style={{
                      alignSelf: 'flex-start',
                      fontSize: '11px',
                      fontWeight: 700,
                      padding: '2px 8px',
                      borderRadius: '999px',
                      backgroundColor:
                        doc.status === 'جاهز للتسليم'
                          ? 'rgba(16, 185, 129, 0.2)'
                          : 'rgba(245, 158, 11, 0.2)',
                      color:
                        doc.status === 'جاهز للتسليم' ? '#6ee7b7' : '#fcd34d',
                    }}
                  >
                    {doc.status}
                  </span>
                </button>
              );
            })}
          </div>
        </aside>

        {/* المحتوى الرئيسي */}
        <main
          style={{
            flex: 1,
            padding: '28px 36px',
            display: 'flex',
            flexDirection: 'column',
            gap: '22px',
          }}
        >
          {/* شريط العنوان وزر مستند جديد */}
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '12px',
            }}
          >
            <button
              type="button"
              onClick={handleNewDocClick}
              style={{
                padding: '9px 16px',
                borderRadius: '10px',
                border: '1px solid #cbd5e1',
                backgroundColor: '#ffffff',
                color: '#0f172a',
                fontSize: '13px',
                fontWeight: 800,
                cursor: 'pointer',
              }}
            >
              + مستند جديد
            </button>

            <div style={{ textAlign: 'right' }}>
              <div
                style={{
                  fontSize: '12px',
                  fontWeight: 800,
                  color: '#047857',
                  letterSpacing: '0.4px',
                }}
              >
                KASIT ARCHIVE
              </div>
              <h1
                style={{
                  margin: 0,
                  fontSize: '26px',
                  fontWeight: 900,
                  color: '#0f172a',
                }}
              >
                معالجة ومراجعة المستندات
              </h1>
            </div>
          </div>

          {/* شريط الخطوات الأربع */}
          <div
            style={{
              backgroundColor: '#ffffff',
              borderRadius: '16px',
              padding: '14px 20px',
              border: '1px solid #e2e8f0',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '12px',
            }}
          >
            {stepsList.map((s) => {
              const isCurrent = step === s.num;
              const isDone = step > s.num;
              return (
                <button
                  key={s.num}
                  type="button"
                  onClick={() => setStep(s.num)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '10px',
                    padding: '8px 14px',
                    borderRadius: '12px',
                    border: 'none',
                    cursor: 'pointer',
                    backgroundColor: isCurrent ? '#d1fae5' : 'transparent',
                    color: isCurrent
                      ? '#065f46'
                      : isDone
                      ? '#047857'
                      : '#64748b',
                    fontWeight: isCurrent ? 800 : 700,
                    fontSize: '13px',
                  }}
                >
                  <span
                    style={{
                      width: '24px',
                      height: '24px',
                      borderRadius: '50%',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: '12px',
                      fontWeight: 800,
                      backgroundColor: isCurrent
                        ? '#059669'
                        : isDone
                        ? '#10b981'
                        : '#e2e8f0',
                      color: isCurrent || isDone ? '#ffffff' : '#475569',
                    }}
                  >
                    {s.num}
                  </span>
                  <span>{s.label}</span>
                </button>
              );
            })}
          </div>

          {/* الخطوة 1: رفع المستند */}
          {step === 1 && (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '320px 1fr',
                gap: '22px',
                alignItems: 'start',
              }}
            >
              <div
                style={{
                  backgroundColor: '#ffffff',
                  borderRadius: '16px',
                  padding: '20px',
                  border: '1px solid #e2e8f0',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '14px',
                }}
              >
                <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 800 }}>
                  مراحل المعالجة
                </h3>
                <div
                  style={{
                    padding: '12px',
                    borderRadius: '12px',
                    backgroundColor: '#f8fafc',
                    border: '1px solid #e2e8f0',
                  }}
                >
                  <div style={{ fontSize: '13px', fontWeight: 800, marginBottom: '4px' }}>
                    1. استخراج يناسب نوع الملف
                  </div>
                  <div style={{ fontSize: '12px', color: '#475569' }}>
                    الصور والصفحات الممسوحة تمر عبر OpenCV و Tesseract OCR.
                  </div>
                </div>
                <div
                  style={{
                    padding: '12px',
                    borderRadius: '12px',
                    backgroundColor: '#f8fafc',
                    border: '1px solid #e2e8f0',
                  }}
                >
                  <div style={{ fontSize: '13px', fontWeight: 800, marginBottom: '4px' }}>
                    2. الثقة لكل جزء
                  </div>
                  <div style={{ fontSize: '12px', color: '#475569' }}>
                    يُقبل المحتوى تلقائياً عند استيفاء حد الثقة، وما دونه يوجّه للمراجعة.
                  </div>
                </div>
                <div
                  style={{
                    padding: '12px',
                    borderRadius: '12px',
                    backgroundColor: '#f8fafc',
                    border: '1px solid #e2e8f0',
                  }}
                >
                  <div style={{ fontSize: '13px', fontWeight: 800, marginBottom: '4px' }}>
                    3. الأصل بجانب النتيجة
                  </div>
                  <div style={{ fontSize: '12px', color: '#475569' }}>
                    قارن النص، صحّح الأجزاء المطلوبة، ثم اعتمد باسم المراجع.
                  </div>
                </div>
              </div>

              <div
                style={{
                  backgroundColor: '#ffffff',
                  borderRadius: '16px',
                  padding: '24px',
                  border: '1px solid #e2e8f0',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '18px',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                  }}
                >
                  <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 800 }}>
                    إضافة مستند
                  </h3>
                  <span style={{ fontSize: '12px', color: '#64748b', fontWeight: 700 }}>
                    ملف واحد كل مرة
                  </span>
                </div>

                <label
                  style={{
                    border: '2px dashed #10b981',
                    borderRadius: '16px',
                    padding: '44px 20px',
                    textAlign: 'center',
                    backgroundColor: '#f0fdf4',
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: '10px',
                  }}
                >
                  <input
                    type="file"
                    accept=".pdf,.png,.jpg,.jpeg"
                    style={{ display: 'none' }}
                    onChange={(e) => handleFileUpload(e.target.files?.[0])}
                  />
                  <span
                    style={{
                      width: '42px',
                      height: '42px',
                      borderRadius: '12px',
                      backgroundColor: '#d1fae5',
                      color: '#047857',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: '20px',
                      fontWeight: 900,
                    }}
                  >
                    ↑
                  </span>
                  <span style={{ fontSize: '15px', fontWeight: 800, color: '#0f172a' }}>
                    اسحب الملف إلى هنا أو اختره من جهازك
                  </span>
                  <span style={{ fontSize: '12px', color: '#64748b', fontWeight: 600 }}>
                    PDF, PNG, JPG
                  </span>
                </label>

                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '12px',
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <label style={{ fontSize: '13px', fontWeight: 700 }}>
                      حد الثقة المطلوب (%):
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={confidenceThreshold}
                      onChange={(e) =>
                        setConfidenceThreshold(Number(e.target.value) || 0)
                      }
                      style={{
                        width: '76px',
                        padding: '7px 10px',
                        borderRadius: '8px',
                        border: '1px solid #cbd5e1',
                        fontSize: '13px',
                        fontWeight: 700,
                      }}
                    />
                  </div>

                  <button
                    type="button"
                    onClick={() => handleFileUpload(null)}
                    style={{
                      padding: '10px 18px',
                      borderRadius: '10px',
                      border: 'none',
                      backgroundColor: '#047857',
                      color: '#ffffff',
                      fontSize: '13px',
                      fontWeight: 800,
                      cursor: 'pointer',
                    }}
                  >
                    بدء المعالجة ←
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* الخطوة 2: استخراج المحتوى */}
          {step === 2 && selectedDoc && (
            <div
              style={{
                backgroundColor: '#ffffff',
                borderRadius: '16px',
                padding: '28px',
                border: '1px solid #e2e8f0',
                display: 'flex',
                flexDirection: 'column',
                gap: '16px',
              }}
            >
              <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 800 }}>
                استخراج محتوى المستند: {selectedDoc.name}
              </h3>
              <p style={{ margin: 0, fontSize: '14px', color: '#475569' }}>
                حد الثقة المحدد: <strong>{confidenceThreshold}%</strong> — دقة القراءة
                الحالية: <strong>{selectedDoc.confidence}%</strong>
              </p>
              <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  disabled={isProcessing}
                  onClick={handleStartProcessing}
                  style={{
                    padding: '10px 20px',
                    borderRadius: '10px',
                    border: 'none',
                    backgroundColor: '#047857',
                    color: '#ffffff',
                    fontSize: '13px',
                    fontWeight: 800,
                    cursor: 'pointer',
                  }}
                >
                  {isProcessing ? 'جاري الاستخراج...' : 'متابعة إلى المراجعة والاعتماد ←'}
                </button>
              </div>
            </div>
          )}

          {/* الخطوة 3 و 4: المراجعة والمقارنة والاعتماد */}
          {(step === 3 || step === 4) && selectedDoc && (
            <div
              style={{
                backgroundColor: '#ffffff',
                borderRadius: '16px',
                padding: '24px',
                border: '1px solid #e2e8f0',
                display: 'flex',
                flexDirection: 'column',
                gap: '20px',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: '12px',
                }}
              >
                <div>
                  <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 900 }}>
                    {selectedDoc.name}
                  </h3>
                  <div style={{ fontSize: '13px', color: '#475569', marginTop: '4px' }}>
                    الحالة: <strong>{selectedDoc.status}</strong> • نسبة الثقة:{' '}
                    <strong>{selectedDoc.confidence}%</strong>
                  </div>
                </div>

                <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                  {!isEditing ? (
                    <button
                      type="button"
                      onClick={() => setIsEditing(true)}
                      style={{
                        padding: '9px 16px',
                        borderRadius: '10px',
                        border: '1px solid #cbd5e1',
                        backgroundColor: '#f8fafc',
                        color: '#0f172a',
                        fontSize: '13px',
                        fontWeight: 800,
                        cursor: 'pointer',
                      }}
                    >
                      تعديل النص
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleSaveEdit}
                      style={{
                        padding: '9px 16px',
                        borderRadius: '10px',
                        border: 'none',
                        backgroundColor: '#2563eb',
                        color: '#ffffff',
                        fontSize: '13px',
                        fontWeight: 800,
                        cursor: 'pointer',
                      }}
                    >
                      حفظ التعديل
                    </button>
                  )}
                </div>
              </div>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr',
                  gap: '20px',
                }}
              >
                {/* النص المستخرج */}
                <div
                  style={{
                    border: '1px solid #e2e8f0',
                    borderRadius: '14px',
                    padding: '16px',
                    backgroundColor: '#f8fafc',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '10px',
                  }}
                >
                  <div style={{ fontSize: '14px', fontWeight: 800 }}>
                    النص المستخرج (OCR)
                  </div>
                  <textarea
                    value={editedText}
                    readOnly={!isEditing}
                    onChange={(e) => setEditedText(e.target.value)}
                    rows={8}
                    style={{
                      width: '100%',
                      padding: '12px',
                      borderRadius: '10px',
                      border: isEditing ? '1px solid #2563eb' : '1px solid #cbd5e1',
                      backgroundColor: '#ffffff',
                      color: '#0f172a',
                      fontSize: '13px',
                      lineHeight: 1.7,
                      resize: 'vertical',
                      boxSizing: 'border-box',
                    }}
                  />
                </div>

                {/* معاينة أصل المستند */}
                <div
                  style={{
                    border: '1px solid #e2e8f0',
                    borderRadius: '14px',
                    padding: '16px',
                    backgroundColor: '#f8fafc',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'center',
                    alignItems: 'center',
                    gap: '10px',
                    minHeight: '220px',
                  }}
                >
                  <div style={{ fontSize: '14px', fontWeight: 800 }}>
                    معاينة أصل المستند
                  </div>
                  {selectedDoc.imageUrl ? (
                    <img
                      src={selectedDoc.imageUrl}
                      alt={selectedDoc.name}
                      style={{
                        maxWidth: '100%',
                        maxHeight: '220px',
                        borderRadius: '10px',
                        objectFit: 'contain',
                      }}
                    />
                  ) : (
                    <div
                      style={{
                        fontSize: '13px',
                        color: '#475569',
                        textAlign: 'center',
                      }}
                    >
                      الملف الأصلي: <strong>{selectedDoc.name}</strong>
                    </div>
                  )}
                </div>
              </div>

              {/* اعتماد باسم المراجع */}
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: '14px',
                  paddingTop: '12px',
                  borderTop: '1px solid #e2e8f0',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <label style={{ fontSize: '13px', fontWeight: 800 }}>
                    اسم المراجع:
                  </label>
                  <input
                    type="text"
                    value={reviewerName}
                    onChange={(e) => setReviewerName(e.target.value)}
                    placeholder="أدخل اسم المراجع"
                    style={{
                      padding: '9px 12px',
                      borderRadius: '10px',
                      border: '1px solid #cbd5e1',
                      fontSize: '13px',
                      fontWeight: 700,
                      minWidth: '220px',
                    }}
                  />
                </div>

                <button
                  type="button"
                  onClick={handleApproveDoc}
                  style={{
                    padding: '10px 22px',
                    borderRadius: '10px',
                    border: 'none',
                    backgroundColor: '#047857',
                    color: '#ffffff',
                    fontSize: '13px',
                    fontWeight: 800,
                    cursor: 'pointer',
                  }}
                >
                  اعتماد المستند ✓
                </button>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* الفوتر */}
      <footer
        style={{
          padding: '14px 36px',
          backgroundColor: '#ffffff',
          borderTop: '1px solid #e2e8f0',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          fontSize: '12px',
          color: '#64748b',
        }}
      >
        <div>KASIT Archive • وحدة معالجة OCR</div>
        <div>جميع الحقوق محفوظة © 2026 - الجامعة الأردنية</div>
      </footer>
      
    </div>
  );
}

export default function OcrReviewPage() {
  return (
    <Suspense fallback={null}>
      <OcrReviewContent />
    </Suspense>
  );
}
