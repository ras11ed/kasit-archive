'use client';
import { useState, useEffect } from 'react';
import Link from 'next/link';
import Swal from 'sweetalert2';

interface AcademicProgram {
  id: string;
  nameAr: string;
  nameEn: string;
}

// خيارات مؤقتة للعرض حتى يزوّدنا راشد بمسار GET للبرامج المسموحة للمستخدم
const FALLBACK_PROGRAMS: AcademicProgram[] = [
  {
    id: '',
    nameAr: 'اختر البرنامج الأكاديمي (أو أدخل UUID البرنامج)',
    nameEn: 'Select Academic Program (or enter program UUID)',
  },
];

export default function CleanUploadKasitArchivePage() {
  const [mounted, setMounted] = useState(false);
  const [lang, setLang] = useState<'ar' | 'en'>('ar');
  const [theme, setTheme] = useState<'dark' | 'light'>('light');

  const [isUploading, setIsUploading] = useState(false);
  const [uploadStatusText, setUploadStatusText] = useState<string>('');
  const [uploadErrorText, setUploadErrorText] = useState<string>('');

  const [isProcessing, setIsProcessing] = useState(false);
  const [showResults, setShowResults] = useState(false);
  const [selectedDocType, setSelectedDocType] = useState('الاعتماد الوطني الأردني (معايير HEAC)');

  const [programs, setPrograms] = useState<AcademicProgram[]>(FALLBACK_PROGRAMS);
  const [selectedProgramId, setSelectedProgramId] = useState<string>('');

  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [uploadedDocId, setUploadedDocId] = useState<string>('');

  useEffect(() => {
    setMounted(true);
  }, []);

  // محاولة جلب البرامج المتاحة للمستخدم عند توفر GET endpoint من الـ Backend
  useEffect(() => {
    if (!mounted) return;
    let cancelled = false;

    const loadUserPrograms = async () => {
      try {
        const res = await fetch('/api/programs', { credentials: 'include' });
        if (!res.ok) return;
        const data = await res.json();
        const list = Array.isArray(data) ? data : data?.programs;
        if (!cancelled && Array.isArray(list) && list.length > 0) {
          const normalized: AcademicProgram[] = list.map((item: Record<string, unknown>) => ({
            id: String(item.id ?? item.programId ?? ''),
            nameAr: String(item.nameAr ?? item.name_ar ?? item.name ?? item.title ?? item.id ?? ''),
            nameEn: String(item.nameEn ?? item.name_en ?? item.name ?? item.title ?? item.id ?? ''),
          }));
          setPrograms(normalized);
          const firstValid = normalized.find((p) => p.id);
          if (firstValid) {
            setSelectedProgramId(firstValid.id);
          }
        }
      } catch {
        // نبقي على القائمة المبدئية لحين جاهزية GET endpoint البرامج
      }
    };

    loadUserPrograms();
    return () => {
      cancelled = true;
    };
  }, [mounted]);

  if (!mounted) return null;

  const isRtl = lang === 'ar';
  const isDark = theme === 'dark';

  const styleConfig = {
    bg: isDark ? '#0b0f19' : '#f8fafc',
    cardBg: isDark ? '#151e32' : '#ffffff',
    itemBg: isDark ? '#1e293b' : '#f1f5f9',
    cardBorder: isDark ? '1px solid #1e293b' : '1px solid #e2e8f0',
    textPrimary: isDark ? '#f8fafc' : '#0f172a',
    textSecondary: isDark ? '#94a3b8' : '#475569',
    primaryBlue: '#2563eb',
    inputBg: isDark ? '#1e293b' : '#ffffff',
    inputBorder: isDark ? '#334155' : '#cbd5e1',
    shadow: isDark
      ? '0 10px 30px rgba(0, 0, 0, 0.4)'
      : '0 4px 20px rgba(0, 0, 0, 0.04)'
  };

  const formatFileSize = (bytes: number) => {
    if (!bytes && bytes !== 0) return '';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  const savePendingOcrDoc = (
    file: File,
    docId?: string,
    extractedTextFromApi?: string,
    confidenceFromApi?: number
  ) => {
    try {
      const previewUrl = URL.createObjectURL(file);
      const pendingDoc = {
        id: docId || `uploaded-${Date.now()}`,
        name: file.name,
        programId: selectedProgramId || undefined,
        status: 'بانتظار المراجعة',
        confidence: typeof confidenceFromApi === 'number' ? confidenceFromApi : 78,
        extractedText:
          extractedTextFromApi ||
          `نص مستخرج للملف: ${file.name}\nالتصنيف: ${selectedDocType}\nيرجى مراجعة النص ومطابقته مع المستند الأصلي قبل الاعتماد.`,
        imageUrl: previewUrl,
      };
      sessionStorage.setItem('pendingOcrDoc', JSON.stringify(pendingDoc));
    } catch {
      // تجاهل أي خطأ في التخزين المحلي
    }
  };

  const uploadToBackend = async (file: File, programId: string): Promise<string | null> => {
    if (isUploading) return null;

    setIsUploading(true);
    setUploadErrorText('');
    setUploadStatusText(isRtl ? 'جاري الرفع... (Uploading...)' : 'Uploading...');

    const formData = new FormData();
    formData.append('file', file);
    formData.append('programId', programId.trim());

    try {
      const response = await fetch('/api/documents/upload', {
        method: 'POST',
        body: formData,
        credentials: 'include',
      });

      const data = await response.json().catch(() => ({}));

      if (response.ok) {
        const returnedId = String(
          data?.document?.id || data?.id || data?.data?.id || ''
        );
        const returnedText =
          data?.extractedText || data?.text || data?.document?.extractedText || '';
        const returnedConfidence =
          typeof data?.confidence === 'number'
            ? data.confidence
            : typeof data?.document?.confidence === 'number'
            ? data.document.confidence
            : undefined;

        if (returnedId) {
          setUploadedDocId(returnedId);
        }

        savePendingOcrDoc(
          file,
          returnedId || undefined,
          returnedText,
          returnedConfidence
        );

        const successMsg =
          data?.message ||
          (isRtl ? 'تم رفع الملف بنجاح إلى النظام!' : 'Upload Successful');

        setUploadStatusText(isRtl ? `نجح الرفع: ${successMsg}` : `Upload Successful: ${successMsg}`);
        setUploadErrorText('');

        Swal.fire({
          icon: 'success',
          title: isRtl ? 'تم الرفع بنجاح' : 'Upload Successful',
          text: successMsg,
          timer: 1500,
          showConfirmButton: false,
          background: isDark ? '#151e32' : '#fff',
          color: isDark ? '#f8fafc' : '#0f172a'
        });

        return returnedId || null;
      } else {
        const backendError =
          data?.error ||
          data?.message ||
          (isRtl ? 'فشل رفع الملف، تحقق من الصلاحيات أو البيانات.' : 'Upload Failed');

        setUploadStatusText(isRtl ? 'فشل الرفع' : 'Upload Failed');
        setUploadErrorText(`${backendError} (${response.status})`);

        Swal.fire({
          icon: 'error',
          title: isRtl ? 'فشل الرفع (Upload Failed)' : 'Upload Failed',
          text: backendError,
          confirmButtonColor: '#ef4444',
          background: isDark ? '#151e32' : '#fff',
          color: isDark ? '#f8fafc' : '#0f172a'
        });

        return null;
      }
    } catch (error) {
      console.error('Error uploading file:', error);
      const netError = isRtl
        ? 'تعذر الاتصال بالخادم، تأكد من تشغيل الـ Backend وجلسة تسجيل الدخول.'
        : 'Server connection failed.';

      setUploadStatusText(isRtl ? 'فشل الرفع' : 'Upload Failed');
      setUploadErrorText(netError);

      Swal.fire({
        icon: 'error',
        title: isRtl ? 'خطأ في الاتصال' : 'Connection Error',
        text: netError,
        confirmButtonColor: '#ef4444',
        background: isDark ? '#151e32' : '#fff',
        color: isDark ? '#f8fafc' : '#0f172a'
      });

      return null;
    } finally {
      setIsUploading(false);
    }
  };

  const handleDirectUploadClick = async () => {
    if (isUploading) return;

    if (!uploadedFile) {
      Swal.fire({
        icon: 'warning',
        title: isRtl ? 'تنبيه هام' : 'Warning',
        text: isRtl ? 'يرجى اختيار ملف أولاً قبل الضغط على Upload.' : 'Please choose a file first.',
        confirmButtonColor: '#2563eb',
        background: isDark ? '#151e32' : '#fff',
        color: isDark ? '#f8fafc' : '#0f172a'
      });
      return;
    }

    if (!selectedProgramId.trim()) {
      const msg = isRtl
        ? 'يرجى تحديد معرف البرنامج الأكاديمي (programId) المسموح لك.'
        : 'Please select or enter a valid programId.';
      setUploadErrorText(msg);
      Swal.fire({
        icon: 'warning',
        title: isRtl ? 'البرنامج الأكاديمي مطلوب' : 'Program Required',
        text: msg,
        confirmButtonColor: '#2563eb',
        background: isDark ? '#151e32' : '#fff',
        color: isDark ? '#f8fafc' : '#0f172a'
      });
      return;
    }

    await uploadToBackend(uploadedFile, selectedProgramId);
  };

  const handleProcess = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isUploading || isProcessing) return;

    if (!uploadedFile) {
      Swal.fire({
        icon: 'warning',
        title: isRtl ? 'تنبيه هام' : 'Warning',
        text: isRtl ? 'يرجى إرفاق ملف أولاً لبدء المعالجة والأرشفة!' : 'Please attach a file first!',
        confirmButtonText: 'حسناً',
        confirmButtonColor: '#2563eb',
        background: isDark ? '#151e32' : '#fff',
        color: isDark ? '#f8fafc' : '#0f172a'
      });
      return;
    }

    if (!selectedProgramId.trim()) {
      const msg = isRtl
        ? 'يرجى اختيار أو إدخال (programId) للبرنامج الأكاديمي قبل الرفع.'
        : 'Please select or enter programId before uploading.';
      setUploadErrorText(msg);
      Swal.fire({
        icon: 'warning',
        title: isRtl ? 'البرنامج الأكاديمي مطلوب' : 'Program Required',
        text: msg,
        confirmButtonColor: '#2563eb',
        background: isDark ? '#151e32' : '#fff',
        color: isDark ? '#f8fafc' : '#0f172a'
      });
      return;
    }

    let docIdToUse = uploadedDocId;
    if (!docIdToUse) {
      const raisedId = await uploadToBackend(uploadedFile, selectedProgramId);
      if (!raisedId && uploadErrorText) {
        return;
      }
      if (raisedId) {
        docIdToUse = raisedId;
      }
    }

    savePendingOcrDoc(uploadedFile, docIdToUse || undefined);
    setIsProcessing(true);
    setTimeout(() => {
      setIsProcessing(false);
      setShowResults(true);
    }, 1000);
  };

  const handleCancel = () => {
    setShowResults(false);
  };

  const ocrReviewHref = uploadedDocId
    ? `/ocr-review?docId=${encodeURIComponent(uploadedDocId)}`
    : '/ocr-review';

  const documentPreviewHref = uploadedDocId
    ? `/document?docId=${encodeURIComponent(uploadedDocId)}`
    : '/document';

  const isSubmitDisabled = isUploading || isProcessing;

  return (
    <div style={{
      minHeight: '100vh',
      backgroundColor: styleConfig.bg,
      color: styleConfig.textPrimary,
      fontFamily: isRtl ? "'Cairo', sans-serif" : "'Plus Jakarta Sans', sans-serif",
      direction: isRtl ? 'rtl' : 'ltr',
      margin: 0,
      padding: 0,
      boxSizing: 'border-box',
      display: 'flex',
      flexDirection: 'column',
      transition: 'all 0.2s ease'
    }}>

      <style jsx global>{`
        @import url('https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800;900&family=Plus+Jakarta+Sans:wght@500;600;700;800&display=swap');
      `}</style>

      {/* الشريط العلوي */}
      <header style={{
        padding: '14px 48px',
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        backgroundColor: styleConfig.cardBg,
        borderBottom: styleConfig.cardBorder,
        boxShadow: styleConfig.shadow
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div style={{
            width: '38px', height: '38px', borderRadius: '10px',
            backgroundColor: '#ffffff',
            border: '1px solid #cbd5e1', padding: '3px',
            display: 'flex', alignItems: 'center', justifyContent: 'center'
          }}>
            <img src="/uj-logo.png.jfif" alt="UJ" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
          </div>
          <div>
            <span style={{ fontSize: '16px', fontWeight: '800', color: styleConfig.textPrimary, display: 'block', letterSpacing: '-0.3px' }}>
              KASIT ARCHIVE ENGINE
            </span>
            <span style={{ fontSize: '11px', color: styleConfig.primaryBlue, fontWeight: '700' }}>
              {isRtl ? 'وحدة أرشفة المستندات ومعالجة الاعتماد الأكاديمي' : 'Document Archiving & Processing Unit'}
            </span>
          </div>
        </div>

        <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
          <button
            type="button"
            onClick={() => setTheme(t => t === 'dark' ? 'light' : 'dark')}
            style={{
              padding: '7px 14px', borderRadius: '8px',
              backgroundColor: isDark ? '#1e293b' : '#ffffff',
              border: '1px solid #cbd5e1', color: styleConfig.textPrimary,
              fontSize: '12px', fontWeight: '700', cursor: 'pointer'
            }}
          >
            {isDark ? (isRtl ? 'الوضع النهاري' : 'Light Mode') : (isRtl ? 'الوضع الليلي' : 'Dark Mode')}
          </button>

          <button
            type="button"
            onClick={() => setLang(l => l === 'ar' ? 'en' : 'ar')}
            style={{
              padding: '7px 14px', borderRadius: '8px',
              backgroundColor: isDark ? '#1e293b' : '#ffffff',
              border: '1px solid #cbd5e1', color: styleConfig.textPrimary,
              fontSize: '12px', fontWeight: '700', cursor: 'pointer'
            }}
          >
            {isRtl ? 'English' : 'العربية'}
          </button>

          <Link href="/dashboard" style={{
            padding: '7px 18px', borderRadius: '8px', backgroundColor: styleConfig.primaryBlue, color: '#fff',
            fontSize: '12px', fontWeight: '800', textDecoration: 'none', boxShadow: '0 4px 12px rgba(37, 99, 235, 0.2)'
          }}>
            {isRtl ? '← العودة للوحة التحكم' : '← Back to Dashboard'}
          </Link>
        </div>
      </header>

      {/* محتوى الصفحة */}
      <main style={{
        flex: 1,
        padding: '32px 48px',
        maxWidth: '1200px',
        margin: '0 auto',
        width: '100%',
        display: 'flex',
        flexDirection: 'column',
        gap: '24px'
      }}>

        <div style={{ textAlign: 'center' }}>
          <h1 style={{ fontSize: '26px', fontWeight: '900', color: styleConfig.textPrimary, margin: '0 0 6px 0' }}>
            {isRtl ? 'رفع وأرشفة مستند أكاديمي' : 'Upload & Archive Academic Document'}
          </h1>
          <p style={{ fontSize: '13px', color: styleConfig.textSecondary, fontWeight: '600', margin: 0 }}>
            {isRtl ? 'إدخال بيانات المستند وتصنيفات الاعتماد للتحليل والأرشفة الآلية' : 'Enter document data and accreditation metrics for automated indexing'}
          </p>

          <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '16px', marginTop: '16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', fontWeight: '800', color: styleConfig.primaryBlue }}>
              <span style={{ width: '24px', height: '24px', borderRadius: '50%', backgroundColor: styleConfig.primaryBlue, color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '11px' }}>1</span>
              {isRtl ? 'تعبئة البيانات وإرفاق الملف' : 'Fill Details & Upload'}
            </div>
            <div style={{ width: '40px', height: '2px', backgroundColor: showResults ? styleConfig.primaryBlue : (isDark ? '#334155' : '#cbd5e1') }}></div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', fontWeight: '800', color: showResults ? '#10b981' : styleConfig.textSecondary }}>
              <span style={{ width: '24px', height: '24px', borderRadius: '50%', backgroundColor: showResults ? '#10b981' : styleConfig.itemBg, color: showResults ? '#fff' : styleConfig.textSecondary, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '11px' }}>2</span>
              {isRtl ? 'معالجة الـ AI وتأكيد الأرشفة' : 'AI Analysis & Confirmation'}
            </div>
          </div>
        </div>

        <form onSubmit={handleProcess} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '24px' }}>

          <div style={{
            backgroundColor: styleConfig.cardBg,
            border: styleConfig.cardBorder,
            borderRadius: '16px',
            padding: '24px',
            boxShadow: styleConfig.shadow,
            display: 'flex', flexDirection: 'column', gap: '16px'
          }}>
            <h3 style={{ fontSize: '15px', fontWeight: '800', color: styleConfig.textPrimary, margin: 0, borderBottom: styleConfig.cardBorder, paddingBottom: '12px' }}>
              {isRtl ? 'بيانات الكادر والمنصب الأكاديمي' : 'Faculty Member & Academic Details'}
            </h3>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '11px', fontWeight: '700', color: styleConfig.textSecondary, marginBottom: '4px' }}>
                  {isRtl ? 'الرتبة الأكاديمية الحالية' : 'Current Rank'}
                </label>
                <select style={{
                  width: '100%', padding: '9px 12px', borderRadius: '8px', backgroundColor: styleConfig.inputBg,
                  border: `1px solid ${styleConfig.inputBorder}`, color: styleConfig.textPrimary, fontSize: '12px', outline: 'none', fontWeight: '600'
                }}>
                  <option>{isRtl ? 'أستاذ مساعد (Assistant Prof)' : 'Assistant Prof'}</option>
                  <option>{isRtl ? 'أستاذ مشارك (Associate Prof)' : 'Associate Prof'}</option>
                  <option>{isRtl ? 'أستاذ (Professor)' : 'Professor'}</option>
                  <option>{isRtl ? 'مدرس (Instructor)' : 'Instructor'}</option>
                </select>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '11px', fontWeight: '700', color: styleConfig.textSecondary, marginBottom: '4px' }}>
                  {isRtl ? 'تاريخ الحصول على الرتبة' : 'Date Obtained'}
                </label>
                <input type="date" style={{
                  width: '100%', padding: '8px 12px', borderRadius: '8px', backgroundColor: styleConfig.inputBg,
                  border: `1px solid ${styleConfig.inputBorder}`, color: styleConfig.textPrimary, fontSize: '12px', outline: 'none', fontWeight: '600'
                }} />
              </div>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '11px', fontWeight: '700', color: styleConfig.textSecondary, marginBottom: '4px' }}>
                {isRtl ? 'المنصب الإداري (إن وجد)' : 'Administrative Position'}
              </label>
              <select style={{
                width: '100%', padding: '9px 12px', borderRadius: '8px', backgroundColor: styleConfig.inputBg,
                border: `1px solid ${styleConfig.inputBorder}`, color: styleConfig.textPrimary, fontSize: '12px', outline: 'none', fontWeight: '600'
              }}>
                <option>{isRtl ? 'بدون منصب إداري' : 'None'}</option>
                <option>{isRtl ? 'رئيس قسم' : 'Department Head'}</option>
                <option>{isRtl ? 'مساعد العميد للشؤون الأكاديمية' : 'Assistant Dean'}</option>
                <option>{isRtl ? 'نائب العميد' : 'Vice Dean'}</option>
              </select>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '11px', fontWeight: '700', color: styleConfig.textSecondary, marginBottom: '4px' }}>
                  {isRtl ? 'التخصص الدقيق' : 'Specialization'}
                </label>
                <input type="text" placeholder={isRtl ? 'مثال: ذكاء اصطناعي' : 'e.g., AI'} style={{
                  width: '100%', padding: '9px 12px', borderRadius: '8px', backgroundColor: styleConfig.inputBg,
                  border: `1px solid ${styleConfig.inputBorder}`, color: styleConfig.textPrimary, fontSize: '12px', outline: 'none', fontWeight: '600'
                }} />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '11px', fontWeight: '700', color: styleConfig.textSecondary, marginBottom: '4px' }}>
                  {isRtl ? 'الشهادات المهنية المعتمدة' : 'Certifications'}
                </label>
                <input type="text" placeholder={isRtl ? 'مثال: ABET Assessor' : 'e.g., ABET Assessor'} style={{
                  width: '100%', padding: '9px 12px', borderRadius: '8px', backgroundColor: styleConfig.inputBg,
                  border: `1px solid ${styleConfig.inputBorder}`, color: styleConfig.textPrimary, fontSize: '12px', outline: 'none', fontWeight: '600'
                }} />
              </div>
            </div>

            <button
              type="submit"
              disabled={isSubmitDisabled}
              style={{
                width: '100%',
                padding: '12px',
                borderRadius: '8px',
                backgroundColor: isSubmitDisabled ? '#94a3b8' : styleConfig.primaryBlue,
                color: '#fff',
                fontSize: '13px',
                fontWeight: '800',
                border: 'none',
                cursor: isSubmitDisabled ? 'not-allowed' : 'pointer',
                marginTop: '8px',
                boxShadow: '0 4px 14px rgba(37, 99, 235, 0.25)',
                transition: 'all 0.2s ease'
              }}
            >
              {isUploading
                ? (isRtl ? 'جاري الرفع... (Uploading...)' : 'Uploading...')
                : isProcessing
                ? (isRtl ? 'جاري معالجة المستند بواسطة الـ AI...' : 'Processing Document...')
                : (isRtl ? 'بدء المعالجة والأرشفة ←' : 'Start Processing →')}
            </button>
          </div>

          <div style={{
            backgroundColor: styleConfig.cardBg,
            border: styleConfig.cardBorder,
            borderRadius: '16px',
            padding: '24px',
            boxShadow: styleConfig.shadow,
            display: 'flex', flexDirection: 'column', gap: '16px'
          }}>
            <h3 style={{ fontSize: '15px', fontWeight: '800', color: styleConfig.textPrimary, margin: 0, borderBottom: styleConfig.cardBorder, paddingBottom: '12px' }}>
              {isRtl ? 'تصنيف الاعتماد والبرنامج الأكاديمي والملف' : 'Accreditation, Academic Program & File Upload'}
            </h3>

            {/* اختيار أو إدخال programId */}
            <div>
              <label style={{ display: 'block', fontSize: '11px', fontWeight: '700', color: styleConfig.textSecondary, marginBottom: '4px' }}>
                {isRtl ? 'البرنامج الأكاديمي المسموح (programId - UUID)' : 'Authorized Academic Program (programId - UUID)'}
              </label>

              {programs.some((p) => Boolean(p.id)) ? (
                <select
                  value={selectedProgramId}
                  onChange={(e) => {
                    setSelectedProgramId(e.target.value);
                    setUploadErrorText('');
                  }}
                  style={{
                    width: '100%', padding: '9px 12px', borderRadius: '8px', backgroundColor: styleConfig.inputBg,
                    border: `1px solid ${styleConfig.inputBorder}`, color: styleConfig.textPrimary, fontSize: '12px', outline: 'none', fontWeight: '600'
                  }}
                >
                  {programs.map((prog, idx) => (
                    <option key={`${prog.id || 'opt'}-${idx}`} value={prog.id}>
                      {isRtl ? prog.nameAr : prog.nameEn}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={selectedProgramId}
                  onChange={(e) => {
                    setSelectedProgramId(e.target.value);
                    setUploadErrorText('');
                  }}
                  placeholder={
                    isRtl
                      ? 'أدخل UUID البرنامج الأكاديمي (مثلاً: 11111111-1111-1111-1111-111111111111)'
                      : 'Enter academic program UUID'
                  }
                  style={{
                    width: '100%', padding: '9px 12px', borderRadius: '8px', backgroundColor: styleConfig.inputBg,
                    border: `1px solid ${styleConfig.inputBorder}`, color: styleConfig.textPrimary, fontSize: '12px', outline: 'none', fontWeight: '600'
                  }}
                />
              )}
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '11px', fontWeight: '700', color: styleConfig.textSecondary, marginBottom: '4px' }}>
                {isRtl ? 'نوع المستند الأكاديمي' : 'Document Type'}
              </label>
              <select
                value={selectedDocType}
                onChange={(e) => setSelectedDocType(e.target.value)}
                style={{
                  width: '100%', padding: '9px 12px', borderRadius: '8px', backgroundColor: styleConfig.inputBg,
                  border: `1px solid ${styleConfig.inputBorder}`, color: styleConfig.textPrimary, fontSize: '12px', outline: 'none', fontWeight: '600'
                }}
              >
                <option value="الاعتماد الوطني الأردني (معايير HEAC)">{isRtl ? 'الاعتماد الوطني الأردني (معايير HEAC)' : 'HEAC Accreditation'}</option>
                <option value="الاعتماد الدولي (معايير ABET)">{isRtl ? 'الاعتماد الدولي (معايير ABET)' : 'ABET Accreditation'}</option>
                <option value="محضر اجتماع مجلس قسم">{isRtl ? 'محضر اجتماع مجلس قسم' : 'Department Council Minutes'}</option>
                <option value="تحديث خطة دراسية">{isRtl ? 'تحديث خطة دراسية' : 'Study Plan Update'}</option>
              </select>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '11px', fontWeight: '700', color: styleConfig.textSecondary, marginBottom: '4px' }}>
                  {isRtl ? 'عدد الطلبة المستجدين بالقسم' : 'New Students Count'}
                </label>
                <input type="number" placeholder={isRtl ? 'مثال: 120' : 'e.g., 120'} style={{
                  width: '100%', padding: '8px 12px', borderRadius: '8px', backgroundColor: styleConfig.inputBg,
                  border: `1px solid ${styleConfig.inputBorder}`, color: styleConfig.textPrimary, fontSize: '12px', outline: 'none', fontWeight: '600'
                }} />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '11px', fontWeight: '700', color: styleConfig.textSecondary, marginBottom: '4px' }}>
                  {isRtl ? 'الموعد النهائي لاتخاذ القرار (Deadline)' : 'Decision Deadline'}
                </label>
                <input type="date" style={{
                  width: '100%', padding: '8px 12px', borderRadius: '8px', backgroundColor: styleConfig.inputBg,
                  border: `1px solid ${styleConfig.inputBorder}`, color: styleConfig.textPrimary, fontSize: '12px', outline: 'none', fontWeight: '600'
                }} />
              </div>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '11px', fontWeight: '700', color: styleConfig.textSecondary, marginBottom: '6px' }}>
                {isRtl ? 'إرفاق ملف المستند (PDF)' : 'Attach Document (PDF)'}
              </label>

              <label style={{
                display: 'block',
                border: uploadedFile ? '2px dashed #10b981' : `2px dashed ${styleConfig.primaryBlue}`,
                borderRadius: '12px',
                padding: '18px 16px',
                textAlign: 'center',
                backgroundColor: uploadedFile
                  ? (isDark ? 'rgba(16, 185, 129, 0.08)' : '#f0fdf4')
                  : (isDark ? 'rgba(37, 99, 235, 0.05)' : '#eff6ff'),
                cursor: isUploading ? 'not-allowed' : 'pointer',
                transition: 'all 0.2s ease'
              }}>
                <input
                  type="file"
                  disabled={isUploading}
                  accept=".pdf,.doc,.docx"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const selectedFile = e.target.files?.[0];
                    if (selectedFile) {
                      setUploadedFile(selectedFile);
                      setUploadedDocId('');
                      setUploadErrorText('');
                      setUploadStatusText('');
                      savePendingOcrDoc(selectedFile);
                    }
                  }}
                />
                <div style={{ fontSize: '13px', fontWeight: '800', color: uploadedFile ? '#10b981' : styleConfig.primaryBlue, marginBottom: '4px' }}>
                  {uploadedFile
                    ? `✓ ${uploadedFile.name}`
                    : (isRtl ? 'اسحب ملف المستند هنا أو انقر للاختيار' : 'Drag & Drop file here or click to browse')}
                </div>
                <div style={{ fontSize: '11px', color: styleConfig.textSecondary, fontWeight: '600' }}>
                  {uploadedFile
                    ? `${isRtl ? 'الحجم' : 'Size'}: ${formatFileSize(uploadedFile.size)} • ${isRtl ? 'النوع' : 'Type'}: ${uploadedFile.type || 'unknown'}`
                    : (isRtl ? 'يدعم ملفات الخطط، التعديلات، ومحاضر الاجتماعات الرسمية' : 'Supports official plans, updates, and meeting minutes')}
                </div>
              </label>

              {/* زر رفع مباشر مع منع الضغط المتكرر */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '10px', gap: '10px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  disabled={isUploading || !uploadedFile}
                  onClick={handleDirectUploadClick}
                  style={{
                    padding: '8px 16px',
                    borderRadius: '8px',
                    backgroundColor: (isUploading || !uploadedFile) ? '#94a3b8' : '#059669',
                    color: '#fff',
                    fontSize: '12px',
                    fontWeight: '800',
                    border: 'none',
                    cursor: (isUploading || !uploadedFile) ? 'not-allowed' : 'pointer'
                  }}
                >
                  {isUploading
                    ? (isRtl ? 'Uploading...' : 'Uploading...')
                    : (isRtl ? 'رفع الملف الآن (Upload)' : 'Upload File')}
                </button>

                {uploadStatusText && (
                  <span style={{ fontSize: '11.5px', fontWeight: '700', color: '#10b981' }}>
                    {uploadStatusText}
                  </span>
                )}
              </div>

              {uploadErrorText && (
                <div style={{
                  marginTop: '8px',
                  padding: '8px 12px',
                  borderRadius: '8px',
                  backgroundColor: 'rgba(239, 68, 68, 0.12)',
                  color: '#ef4444',
                  fontSize: '11.5px',
                  fontWeight: '700'
                }}>
                  {uploadErrorText}
                </div>
              )}
            </div>

          </div>

        </form>

        {showResults && (
          <div style={{
            backgroundColor: styleConfig.cardBg,
            border: '1px solid #10b981',
            borderRadius: '16px',
            padding: '20px 24px',
            boxShadow: styleConfig.shadow,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '16px'
          }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '6px' }}>
                <span style={{ fontSize: '15px', fontWeight: '900', color: styleConfig.textPrimary }}>
                  {isRtl ? 'نتائج استخراج البيانات والتحليل الأكاديمي' : 'Document Extraction & Analysis Results'}
                </span>
                <span style={{ padding: '3px 10px', borderRadius: '12px', backgroundColor: 'rgba(16, 185, 129, 0.15)', color: '#10b981', fontSize: '11px', fontWeight: '800' }}>
                  {isRtl ? 'دقة القراءة: 98.4%' : 'Accuracy: 98.4%'}
                </span>
              </div>
              <div style={{ fontSize: '12px', color: styleConfig.textSecondary, fontWeight: '600' }}>
                {isRtl
                  ? `التصنيف: ${selectedDocType} • الموعد النهائي: 01-11-2026 • الحالة: مطابقة كاملة لشروط الجودة`
                  : `Classification: ${selectedDocType} • Deadline: 01-11-2026 • Status: Fully Compliant`}
              </div>
            </div>

            <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={handleCancel}
                style={{
                  padding: '10px 18px', borderRadius: '8px', backgroundColor: '#ef4444', color: '#fff',
                  fontSize: '12px', fontWeight: '800', border: 'none', cursor: 'pointer',
                  boxShadow: '0 4px 12px rgba(239, 68, 68, 0.2)'
                }}
              >
                {isRtl ? 'إلغاء العملية' : 'Cancel Process'}
              </button>

              <Link
                href={ocrReviewHref}
                style={{
                  padding: '10px 18px', borderRadius: '8px', backgroundColor: styleConfig.primaryBlue, color: '#fff',
                  fontSize: '12px', fontWeight: '800', textDecoration: 'none',
                  boxShadow: '0 4px 12px rgba(37, 99, 235, 0.25)'
                }}
              >
                {isRtl ? 'مراجعة النص (OCR) ←' : 'Review OCR Text →'}
              </Link>

              <button
                type="button"
                onClick={() => { window.location.href = documentPreviewHref; }}
                style={{
                  padding: '10px 20px', borderRadius: '8px', backgroundColor: '#10b981', color: '#fff',
                  fontSize: '12px', fontWeight: '800', border: 'none', cursor: 'pointer',
                  boxShadow: '0 4px 12px rgba(16, 185, 129, 0.25)'
                }}
              >
                {isRtl ? 'تأكيد واعتماد الأرشفة النهائية ✓' : 'Confirm & Finalize Archiving ✓'}
              </button>
            </div>
          </div>
        )}

      </main>

      <footer style={{
        padding: '14px 48px',
        backgroundColor: styleConfig.cardBg,
        borderTop: styleConfig.cardBorder,
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        fontSize: '11px',
        color: styleConfig.textSecondary
      }}>
        <div>{isRtl ? 'نظام أرشفة KASIT - وحدة الرفع والأرشفة' : 'KASIT Archive System - Upload Unit'}</div>
        <div style={{ fontWeight: '700' }}>
          {isRtl ? 'جميع الحقوق محفوظة © 2026 - الجامعة الأردنية' : 'All rights reserved © 2026 - The University of Jordan'}
        </div>
      </footer>

    </div>
  );
}