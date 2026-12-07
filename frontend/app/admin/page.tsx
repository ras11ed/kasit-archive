'use client';
import { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

interface CurrentUser {
  id?: string | number;
  name?: string;
  email?: string;
  role?: string;
}

const ADMIN_ROLES = ['admin', 'super_admin', 'مشرف', 'مدير النظام'];

function extractUserObject(raw: unknown): CurrentUser | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (obj.user && typeof obj.user === 'object') {
    return obj.user as CurrentUser;
  }
  if (obj.data && typeof obj.data === 'object') {
    const dataObj = obj.data as Record<string, unknown>;
    if (dataObj.user && typeof dataObj.user === 'object') {
      return dataObj.user as CurrentUser;
    }
    return dataObj as CurrentUser;
  }
  return obj as CurrentUser;
}

function readStoredUser(): CurrentUser | null {
  const keys = ['user', 'currentUser', 'authUser', 'auth', 'profile', 'session'];
  for (const key of keys) {
    try {
      const fromLocal = localStorage.getItem(key);
      if (fromLocal) {
        const parsed = extractUserObject(JSON.parse(fromLocal));
        if (parsed && (parsed.role || parsed.email || parsed.name)) {
          return parsed;
        }
      }
      const fromSession = sessionStorage.getItem(key);
      if (fromSession) {
        const parsed = extractUserObject(JSON.parse(fromSession));
        if (parsed && (parsed.role || parsed.email || parsed.name)) {
          return parsed;
        }
      }
    } catch {
      // تجاهل القيم غير القابلة للتحليل كـ JSON
    }
  }
  return null;
}

function hasAdminRole(role?: string): boolean {
  if (!role) return false;
  return ADMIN_ROLES.includes(role.trim().toLowerCase()) || ADMIN_ROLES.includes(role.trim());
}

export default function CleanAdminControlPanelPage() {
  const router = useRouter();
  const [mounted, setMounted] = useState(false);
  const [authStatus, setAuthStatus] = useState<'checking' | 'authorized' | 'denied'>('checking');
  const [currentUser, setCurrentUser] = useState<CurrentUser | null>(null);

  const [lang, setLang] = useState<'ar' | 'en'>('ar');
  const [theme, setTheme] = useState<'dark' | 'light'>('light');
  const [activeTab, setActiveTab] = useState<'pending' | 'members'>('pending');

  const [requests, setRequests] = useState([
    {
      id: 1,
      name: 'د. أحمد الخلايلة',
      email: 'ahmad.kh@ju.edu.jo',
      department: 'علم الحاسوب (CS)',
      role: 'عضو هيئة تدريس'
    },
    {
      id: 2,
      name: 'د. سارة العبادي',
      email: 'sara.abadi@ju.edu.jo',
      department: 'تكنولوجيا معلومات الأعمال (BIT)',
      role: 'رئيس قسم'
    }
  ]);

  useEffect(() => {
    setMounted(true);

    const verifyAdminAccess = async () => {
      const cachedUser = readStoredUser();
      if (cachedUser) {
        setCurrentUser(cachedUser);
        if (hasAdminRole(cachedUser.role)) {
          setAuthStatus('authorized');
        }
      }

      try {
        const res = await fetch('/api/auth/me', {
          method: 'GET',
          credentials: 'include',
          cache: 'no-store'
        });

        if (res.ok) {
          const payload = await res.json();
          const apiUser = extractUserObject(payload);
          if (apiUser) {
            setCurrentUser(apiUser);
            if (hasAdminRole(apiUser.role)) {
              setAuthStatus('authorized');
              return;
            }
          }
        }
      } catch {
        // في حال عدم جاهزية /api/auth/me نعتمد على البيانات المحلية إن كانت موجودة
      }

      if (!cachedUser || !hasAdminRole(cachedUser.role)) {
        setAuthStatus('denied');
        // إذا أردت التحويل التلقائي الفوري للمستخدم غير المخول، احذف علامتي // من السطر التالي:
        // router.replace('/dashboard');
      }
    };

    verifyAdminAccess();
  }, [router]);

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
    shadow: isDark
      ? '0 10px 30px rgba(0, 0, 0, 0.4)'
      : '0 4px 20px rgba(0, 0, 0, 0.04)'
  };

  if (authStatus === 'checking') {
    return (
      <div style={{
        minHeight: '100vh',
        backgroundColor: styleConfig.bg,
        color: styleConfig.textPrimary,
        fontFamily: isRtl ? "'Cairo', sans-serif" : "'Plus Jakarta Sans', sans-serif",
        direction: isRtl ? 'rtl' : 'ltr',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontSize: '14px',
        fontWeight: '700'
      }}>
        {isRtl ? 'جاري التحقق من صلاحيات المشرف...' : 'Verifying administrator permissions...'}
      </div>
    );
  }

  if (authStatus === 'denied') {
    return (
      <div style={{
        minHeight: '100vh',
        backgroundColor: styleConfig.bg,
        color: styleConfig.textPrimary,
        fontFamily: isRtl ? "'Cairo', sans-serif" : "'Plus Jakarta Sans', sans-serif",
        direction: isRtl ? 'rtl' : 'ltr',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '24px'
      }}>
        <div style={{
          maxWidth: '460px',
          width: '100%',
          backgroundColor: styleConfig.cardBg,
          border: styleConfig.cardBorder,
          borderRadius: '16px',
          padding: '28px',
          boxShadow: styleConfig.shadow,
          textAlign: 'center'
        }}>
          <h1 style={{ fontSize: '20px', fontWeight: '900', margin: '0 0 10px 0' }}>
            {isRtl ? 'غير مصرح لك بالدخول إلى لوحة المشرف' : 'Access Denied — Admin Only'}
          </h1>
          <p style={{ fontSize: '13px', color: styleConfig.textSecondary, fontWeight: '600', margin: '0 0 20px 0' }}>
            {isRtl
              ? `حسابك الحالي${currentUser?.role ? ` (${currentUser.role})` : ''} لا يملك صلاحية الوصول إلى هذه الصفحة.`
              : `Your current account${currentUser?.role ? ` (${currentUser.role})` : ''} does not have administrator privileges.`}
          </p>
          <Link
            href="/dashboard"
            style={{
              display: 'inline-block',
              padding: '9px 20px',
              borderRadius: '8px',
              backgroundColor: styleConfig.primaryBlue,
              color: '#fff',
              fontSize: '12px',
              fontWeight: '800',
              textDecoration: 'none'
            }}
          >
            {isRtl ? '← العودة للوحة الرئيسية' : '← Back to Dashboard'}
          </Link>
        </div>
      </div>
    );
  }

  const handleAction = (id: number) => {
    setRequests(prev => prev.filter(req => req.id !== id));
  };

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

      {/* 1. الشريط العلوي (Header) */}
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
              KASIT ARCHIVE
            </span>
            <span style={{ fontSize: '11px', color: styleConfig.primaryBlue, fontWeight: '700' }}>
              {isRtl
                ? `لوحة تحكم المشرف${currentUser?.name ? ` • ${currentUser.name}` : ''}`
                : `Admin Control Panel${currentUser?.name ? ` • ${currentUser.name}` : ''}`}
            </span>
          </div>
        </div>

        <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
          <button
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
            {isRtl ? '← العودة للوحة الرئيسية' : '← Back to Dashboard'}
          </Link>
        </div>
      </header>

      {/* 2. جسم المحتوى الإداري */}
      <main style={{
        flex: 1,
        padding: '36px 48px',
        maxWidth: '1200px',
        margin: '0 auto',
        width: '100%'
      }}>

        <div style={{ textAlign: 'center', marginBottom: '28px' }}>
          <h1 style={{ fontSize: '26px', fontWeight: '900', color: styleConfig.textPrimary, margin: '0 0 6px 0' }}>
            {isRtl ? 'لوحة تحكم المشرف' : 'Admin Control Panel'}
          </h1>
          <p style={{ fontSize: '13px', color: styleConfig.textSecondary, fontWeight: '600', margin: 0 }}>
            {isRtl ? 'إدارة صلاحيات أعضاء هيئة التدريس والوظائف الإدارية والطلبات المعلقة' : 'Manage faculty roles, permissions, and pending registration requests'}
          </p>
        </div>

        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '24px' }}>
          <div style={{
            display: 'inline-flex', gap: '4px',
            backgroundColor: isDark ? '#1e293b' : '#e2e8f0',
            padding: '4px', borderRadius: '10px'
          }}>
            <button
              onClick={() => setActiveTab('pending')}
              style={{
                padding: '8px 22px', borderRadius: '7px', fontSize: '12px', fontWeight: '800', cursor: 'pointer', border: 'none',
                backgroundColor: activeTab === 'pending' ? styleConfig.primaryBlue : 'transparent',
                color: activeTab === 'pending' ? '#fff' : styleConfig.textSecondary,
                transition: 'all 0.2s ease'
              }}
            >
              {isRtl ? `طلبات التسجيل المعلقة (${requests.length})` : `Pending Requests (${requests.length})`}
            </button>
            <button
              onClick={() => setActiveTab('members')}
              style={{
                padding: '8px 22px', borderRadius: '7px', fontSize: '12px', fontWeight: '800', cursor: 'pointer', border: 'none',
                backgroundColor: activeTab === 'members' ? styleConfig.primaryBlue : 'transparent',
                color: activeTab === 'members' ? '#fff' : styleConfig.textSecondary,
                transition: 'all 0.2s ease'
              }}
            >
              {isRtl ? 'إدارة أعضاء هيئة التدريس والصلاحيات' : 'Faculty & Roles Management'}
            </button>
          </div>
        </div>

        <div style={{
          backgroundColor: styleConfig.cardBg,
          border: styleConfig.cardBorder,
          borderRadius: '16px',
          padding: '28px',
          boxShadow: styleConfig.shadow
        }}>

          {activeTab === 'pending' ? (
            <div>
              <h3 style={{ fontSize: '15px', fontWeight: '800', color: styleConfig.textPrimary, marginBottom: '18px' }}>
                {isRtl ? 'الطلبات الجديدة بانتظار الموافقة' : 'New Registration Requests Pending Approval'}
              </h3>

              {requests.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '32px', color: styleConfig.textSecondary, fontWeight: '600', fontSize: '13px' }}>
                  {isRtl ? 'لا توجد طلبات معلقة حالياً' : 'No pending registration requests'}
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  {requests.map((req) => (
                    <div key={req.id} style={{
                      padding: '16px 20px', borderRadius: '10px',
                      backgroundColor: styleConfig.itemBg,
                      border: styleConfig.cardBorder,
                      display: 'flex', justifyContent: 'space-between', alignItems: 'center'
                    }}>
                      <div>
                        <div style={{ fontSize: '14px', fontWeight: '800', color: styleConfig.textPrimary, marginBottom: '4px' }}>
                          {req.name} <span style={{ fontSize: '12px', color: styleConfig.primaryBlue, fontWeight: '700' }}>({req.email})</span>
                        </div>
                        <div style={{ fontSize: '12px', color: styleConfig.textSecondary, fontWeight: '600' }}>
                          {isRtl ? `القسم: ${req.department} • المطلوب: ${req.role}` : `Dept: ${req.department} • Role: ${req.role}`}
                        </div>
                      </div>

                      <div style={{ display: 'flex', gap: '10px' }}>
                        <button
                          onClick={() => handleAction(req.id)}
                          style={{
                            padding: '8px 18px', borderRadius: '6px',
                            backgroundColor: '#10b981', color: '#fff',
                            border: 'none', fontSize: '12px', fontWeight: '800', cursor: 'pointer'
                          }}
                        >
                          {isRtl ? 'موافقة' : 'Approve'}
                        </button>

                        <button
                          onClick={() => handleAction(req.id)}
                          style={{
                            padding: '8px 18px', borderRadius: '6px',
                            backgroundColor: '#ef4444', color: '#fff',
                            border: 'none', fontSize: '12px', fontWeight: '800', cursor: 'pointer'
                          }}
                        >
                          {isRtl ? 'رفض' : 'Reject'}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div style={{ textAlign: 'center', padding: '32px 20px', color: styleConfig.textSecondary }}>
              <p style={{ fontSize: '13px', fontWeight: '700' }}>
                {isRtl ? 'قائمة أعضاء هيئة التدريس المسجلين وتعديل أدوارهم' : 'Active faculty directory and RBAC permissions management'}
              </p>
            </div>
          )}

        </div>

      </main>

      {/* 3. الفوتر */}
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
        <div>{isRtl ? 'نظام أرشفة KASIT - لوحة المشرف' : 'KASIT Archive System - Admin Panel'}</div>
        <div style={{ fontWeight: '700' }}>
          {isRtl ? 'جميع الحقوق محفوظة © 2026 - الجامعة الأردنية' : 'All rights reserved © 2026 - The University of Jordan'}
        </div>
      </footer>

    </div>
  );
}