"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import OcrRecovery from "@/components/OcrRecovery";
import { useRouter, useSearchParams } from "next/navigation";

import AppShell, { useApp } from "@/components/AppShell";
import { PdfOptions, type PdfMode } from "@/components/PdfMode";
import { Sparkles } from "lucide-react";
import OriginalPreview from "@/components/OriginalPreview";
import ArchiveControls, {
  type ArchiveDetails,
} from "@/components/ArchiveControls";
import RichContent, {
  unitLabel,
  type ContentUnit,
} from "@/components/RichContent";
import {
  api,
  BUSY_STATUSES,
  buttonClass,
  Card,
  formatBytes,
  formatDate,
  Notice,
  StatusBadge,
  type DocumentStatus,
} from "@/components/ui";

export interface DocumentDetails extends ArchiveDetails {
  canReview: boolean;
  isMine:boolean;
  fileName: string;
  fileType: string;
  fileSize: number;
  status: DocumentStatus;
  processingError: string | null;
  createdAt: string;
  indexDelayed?: boolean;
  reviewedAt: string | null;
  uploadedBy: string;
  reviewedBy: string | null;
}

// The approved text, as reviewers corrected it and as the assistant searches it.
function ApprovedText({ id }: { id: string }) {
  const { t } = useApp();
  const [units, setUnits] = useState<ContentUnit[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api<{ units: ContentUnit[] }>(`/api/documents/${id}/review`)
      .then(({ units }) => setUnits(units))
      .catch((e) => setError(e.message));
  }, [id]);

  return (
    <Card title={units?.some(u => u.contentFormat === "structured_cells") ? t("الجدول المعتمد", "Approved spreadsheet") : t("النص المعتمد", "Approved text")}>
      {error && <Notice>{t("تعذّر عرض النسخة المعتمدة. يمكنك فتح الملف الأصلي أدناه أو المحاولة لاحقًا.", "The approved copy is unavailable. Open the original below or try again later.")}</Notice>}
      {!units && !error && (
        <p className="text-sm text-slate-500">
          {t("جاري التحميل…", "Loading…")}
        </p>
      )}
      <div className="divide-y divide-slate-200 dark:divide-slate-800">
        {units?.map((unit) => (
          <article key={unit.unitId} className="py-5 first:pt-0 last:pb-0">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs font-bold">
              {units.length > 1 && (
                <h3 className="text-slate-500">{unitLabel(unit, t)}</h3>
              )}
              {unit.reference.kind === "pdf_page" &&
                unit.reference.pageNumber && (
                  <a
                    href={`/api/documents/${id}/file#page=${unit.reference.pageNumber}&view=Fit`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-blue-600 hover:underline dark:text-blue-400"
                  >
                    {t("افتح الصفحة الأصلية", "Open original page")} ↗
                  </a>
                )}
            </div>
            {unit.reference.kind === "pdf_page" &&
              unit.content.trim().length < 100 && (
                <p className="mb-3 rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">
                  {t(
                    "النص المستخرج قصير. افتح الصفحة الأصلية للتحقق من الصور والكتابة اليدوية.",
                    "Little text was extracted. Check the original page for images and handwriting.",
                  )}
                </p>
              )}
            <RichContent content={unit.content} format={unit.contentFormat} />
          </article>
        ))}
      </div>
    </Card>
  );
}

function ReviewLink({ doc }: { doc: DocumentDetails }) {
  const { t } = useApp();
  const [reading, setReading] = useState(false);
  const [summary, setSummary] = useState<{
    canRecover?: boolean;
    replaceKey?: string;
    missing?: boolean;
    blank?: number;
    total?: number;
  }>();
  useEffect(() => {
    if (!/\.pdf$/i.test(doc.fileName)) return;
    const ctrl = new AbortController();
    api<{ missing?: boolean; blank?: number; total?: number }>(
      "/api/documents/" + doc.id + "/review?summary=1",
      { signal: ctrl.signal },
    )
      .then(setSummary)
      .catch(() => {});
    return () => ctrl.abort();
  }, [doc.id, doc.fileName]);
  const problem =
    summary && (summary.missing || summary.total === 0 || !!summary.blank);
  return (
    <div className="space-y-3">
      {problem && !reading && (
        <p
          className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm leading-6 text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100"
          role="status"
        >
          {summary.missing || !summary.total
            ? t(
                "نتيجة الاستخراج غير متاحة. يمكنك التحقق من الأصل.",
                "Extraction unavailable. Check the original.",
              )
            : t("صفحات بدون نص مستخرج", "Pages without extracted text") +
              " (" +
              summary.blank +
              " / " +
              summary.total +
              ")"}
        </p>
      )}
      {problem && summary?.canRecover && (
        <OcrRecovery
          id={doc.id}
          replaceKey={summary.replaceKey}
          onLock={setReading}
        />
      )}
      {!reading && (
        <Link
          href={"/ocr-review?docId=" + doc.id}
          className={
            problem && summary?.canRecover
              ? "block text-center text-sm font-bold text-blue-600 hover:underline dark:text-blue-300"
              : buttonClass + " w-full"
          }
        >
          {problem
            ? t("مقارنة الصفحات بالأصل", "Compare pages with original")
            : t(
                "مراجعة النص المستخرج واعتماده",
                "Review and approve extracted text",
              )}
        </Link>
      )}
    </div>
  );
}
function DocumentView({
  id,
  onLoaded,
}: {
  id: string;
  onLoaded: (doc: DocumentDetails) => void;
}) {
  const { t, lang } = useApp();
  const router=useRouter();
  const openReview=useSearchParams().get('review')==='1';
  const [doc, setDoc] = useState<DocumentDetails | null>(null);
  const [error, setError] = useState("");
  const [retryMode, setRetryMode] = useState<PdfMode>("missing_text");
  const [retrying, setRetrying] = useState(false);
  const [pollKey, setPollKey] = useState(0);

  const load = useCallback(
    (signal: AbortSignal) =>
      api<{ document: DocumentDetails }>(`/api/documents/${id}`, { signal })
        .then(({ document }) => {
          if (signal.aborted) return null;
          setError("");
          setDoc(document);
          onLoaded(document);
          if(openReview&&document.isMine&&document.canReview&&document.status==="pending_review"){
             router.replace("/ocr-review?docId="+id);
          }
          return document;
        })
        .catch((e) => {
          if (!signal.aborted) setError(e.message);
          return null;
        }),
    [id, onLoaded,openReview,router],
  );

  // Poll while the AI service is working on it.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController();
    const tick = () =>
      load(controller.signal).then(
        (d) =>
          !controller.signal.aborted &&
          d &&
          !d.indexDelayed &&
          BUSY_STATUSES.includes(d.status) &&
          (timer = setTimeout(tick, 3000)),
      );
    tick();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [load, pollKey]);

  const retry = async () => {
    setRetrying(true);
    try {
      await api(`/api/documents/${id}/process`, {
        method: "POST",
        json:
          doc && !doc.reviewedAt && /\.pdf$/i.test(doc.fileName)
            ? { pdfMode: retryMode }
            : {},
      });
      setPollKey((k) => k + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRetrying(false);
    }
  };

  if (error && !doc) return <Notice>{error}</Notice>;
  if (!doc)
    return (
      <p className="text-sm text-slate-500">{t("جاري التحميل…", "Loading…")}</p>
    );

  const rows: [string, React.ReactNode][] = [
    [
      t("الحالة", "Status"),
      <StatusBadge key="s" status={doc.status} lang={lang} />,
    ],
    [t("البرنامج", "Program"), doc.programs.map((p) => p.name).join("، ")],
    [t("الحجم", "Size"), formatBytes(doc.fileSize)],
    [
      t("رفعه", "Uploaded by"),
      `${doc.uploadedBy} · ${formatDate(doc.createdAt, lang)}`,
    ],
    [
      t("اعتمده", "Approved by"),
      doc.reviewedBy
        ? `${doc.reviewedBy} · ${formatDate(doc.reviewedAt, lang)}`
        : "—",
    ],
  ];

  return (
    <div className="space-y-6">
      <div>
        <Link href="/dashboard" className="text-xs font-bold text-blue-600">
          {t("→ المستندات", "← Documents")}
        </Link>
        <h1
          className="mt-1 wrap-anywhere text-xl font-black sm:text-2xl"
          dir="auto"
        >
          {doc.fileName}
        </h1>
      </div>

      <div className="grid gap-6 lg:grid-cols-[340px_minmax(0,1fr)]">
        <div className="space-y-4">
          <Card title={t("التفاصيل", "Details")}>
            <dl className="space-y-3 text-sm">
              {rows.map(([label, value]) => (
                <div key={label}>
                  <dt className="text-xs font-bold text-slate-500">{label}</dt>
                  <dd className="font-semibold wrap-anywhere">{value}</dd>
                </div>
              ))}
            </dl>
          </Card>

          {doc.indexDelayed && (
            <Notice>
              {t(
                "مرّ أكثر من ١٥ دقيقة على الاعتماد ولم تكتمل الفهرسة. لا ترفع نسخة جديدة. حدّث الحالة أو اطلب من المدير التحقق من المعالجة.",
                "Indexing has taken over 15 minutes since approval. Avoid re-uploading. Refresh or ask the administrator to check processing.",
              )}
              <button
                className="ms-2 font-bold underline"
                onClick={() => setPollKey((x) => x + 1)}
              >
                {t("تحديث الحالة", "Refresh status")}
              </button>
            </Notice>
          )}
          {!doc.indexDelayed && BUSY_STATUSES.includes(doc.status) && (
            <Notice tone="info">
              {doc.status === "indexing" && doc.isMine && doc.reviewedAt
                ? t("تم الاعتماد. سيصبح المستند متاحًا لفِكر عند اكتمال الفهرسة.", "Approved. Fikr can use this document when indexing finishes.")
                : openReview && doc.isMine && doc.canReview && ["uploaded", "processing"].includes(doc.status)
                ? t("جارٍ استخراج النص. ستُفتح المراجعة تلقائيًا لتتمكن من اعتماد ملفك بنفسك.", "Extracting text. Review will open automatically so you can approve your file.")
                : doc.status === "indexing"
                ? t(
                    "جاري فهرسة النص المعتمد للبحث…",
                    "Indexing the approved text for search…",
                  )
                : t(
                    "جاري استخراج النص من المستند…",
                    "Extracting text from the document…",
                  )}
            </Notice>
          )}

          {doc.status==="pending_review"&&!doc.canReview&&<Notice>{doc.isMine?t("تغيّرت صلاحيات التخصصات. تحقّق مع مدير النظام من إتاحة جميع وجهات الملف.","Program access changed. Ask the administrator to check all destinations."):t("اعتماد الملف المشترك متاح لصاحبه أو لمشرف مخوّل بجميع وجهاته.","The uploader or a manager covering all destinations can approve this shared file.")}</Notice>}
          {doc.canReview && doc.status === "pending_review" && (
            <ReviewLink key={doc.id} doc={doc} />
          )}

          {doc.status === "failed" && (
            <div className="space-y-3">
              <Notice>
                {doc.processingError ||
                  t("فشلت المعالجة.", "Processing failed.")}
              </Notice>
              {doc.canReview &&
                !doc.reviewedAt &&
                /\.pdf$/i.test(doc.fileName) && (
                  <PdfOptions
                    value={retryMode}
                    onChange={setRetryMode}
                    disabled={retrying}
                  />
                )}
              {doc.canReview &&
                (!doc.reviewedAt &&
                /\.pdf$/i.test(doc.fileName) &&
                retryMode === "all_pages" ? (
                  <OcrRecovery id={doc.id} failed onLock={setRetrying} />
                ) : (
                  <button
                    onClick={retry}
                    disabled={retrying}
                    className={`${buttonClass} w-full`}
                  >
                    {retrying
                      ? t("جاري إعادة المحاولة…", "Retrying…")
                      : t("إعادة المعالجة", "Retry processing")}
                  </button>
                ))}
            </div>
          )}

          {doc.published && (
            <Link
              className="flex items-center gap-3 rounded-2xl bg-linear-to-l from-blue-700 to-indigo-700 p-4 text-sm font-bold text-white shadow-sm hover:brightness-110"
              href={"/chat?docId=" + doc.id}
            >
              <Sparkles size={20} />
              {t("اسأل فِكر عن هذا المستند", "Ask Fikr about this document")} ↗
            </Link>
          )}

          <ArchiveControls doc={doc} />
          {error && <Notice>{error}</Notice>}
        </div>

        <div className="min-w-0 space-y-6">
          {doc.status === "indexed" && <ApprovedText key={doc.id} id={doc.id} />}
          <Card title={t("المستند الأصلي", "Original document")}>
            <OriginalPreview
              id={doc.id}
              fileType={doc.fileType}
              fileName={doc.fileName}
            />
          </Card>
        </div>
      </div>
    </div>
  );
}

function DocumentPage() {
  const id = useSearchParams().get("docId") ?? "";
  const [assistant, setAssistant] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const onLoaded = useCallback(
    (doc: DocumentDetails) =>
      setAssistant(doc.published ? { id: doc.id, name: doc.fileName } : null),
    [],
  );

  return (
    <AppShell assistantDocument={assistant}>
      <DocumentView key={id} id={id} onLoaded={onLoaded} />
    </AppShell>
  );
}

export default function Page() {
  return (
    <Suspense>
      <DocumentPage />
    </Suspense>
  );
}
