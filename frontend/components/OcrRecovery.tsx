"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LoaderCircle, ScanText, RefreshCw } from "lucide-react";
import { useApp } from "./AppShell";
import {
  api,
  buttonClass,
  secondaryButtonClass,
  type DocumentStatus,
} from "./ui";

type Phase = "ready" | "confirm" | "starting" | "reading" | "paused" | "failed";
type Props = {
  id: string;
  replaceKey?: string;
  failed?: boolean;
  disabled?: boolean;
  onLock?: (active: boolean) => void;
  onReady?: () => void;
};

// Both document details and review use the same operation. Polling never re-submits an OCR job.
export default function OcrRecovery({
  id,
  replaceKey,
  failed = false,
  disabled,
  onLock,
  onReady,
}: Props) {
  const { t } = useApp();
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>("ready");
  const [error, setError] = useState("");
  const lock = useRef(false);
  const url = "/api/documents/" + id;
  const review = "/ocr-review?docId=" + id;
  const details = "/document?docId=" + id;
  const complete = useRef(onReady);
  useEffect(() => {
    complete.current = onReady;
  }, [onReady]);
  useEffect(() => {
    if (phase !== "reading") return;
    const ctrl = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let failures = 0;
    const started = Date.now();
    async function check() {
      try {
        const { document } = await api<{
          document: { status: DocumentStatus; canReview: boolean };
        }>(url, { signal: ctrl.signal });
        if (ctrl.signal.aborted) return;
        failures = 0;
        if (document.status === "pending_review" && document.canReview) {
          if (complete.current) complete.current();
          else router.replace(review);
          return;
        }
        if (document.status === "failed") {
          setPhase("failed");
          return;
        }
        if (
          document.status !== "processing" &&
          document.status !== "uploaded"
        ) {
          window.location.replace(details);
          return;
        }
      } catch {
        if (ctrl.signal.aborted) return;
        failures++;
      }
      const elapsed = Date.now() - started;
      if (failures >= 3 || elapsed > 180000) {
        setPhase("paused");
        return;
      }
      timer = setTimeout(check, elapsed > 30000 ? 5500 : 2000);
    }
    timer = setTimeout(check, 800);
    return () => {
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [phase, url, review, details, router]);
  async function start() {
    if (disabled || lock.current) return;
    if (replaceKey && phase !== "confirm") {
      setPhase("confirm");
      return;
    }
    lock.current = true;
    setError("");
    onLock?.(true);
    setPhase("starting");
    try {
      await api(url + "/process", {
        method: "POST",
        json: { pdfMode: "all_pages", recover: !failed, replaceKey },
      });
      setPhase("reading");
    } catch (e) {
      if (e instanceof TypeError) {
        setPhase("paused");
        return;
      }
      setError(e instanceof Error ? e.message : String(e));
      setPhase("ready");
      lock.current = false;
      onLock?.(false);
    }
  }
  if (phase === "reading" || phase === "starting")
    return (
      <div
        role="status"
        className="space-y-2 rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm text-blue-900 dark:border-blue-800 dark:bg-blue-950 dark:text-blue-100"
      >
        <strong className="flex items-center gap-2">
          <LoaderCircle size={18} className="animate-spin" />
          {phase === "starting"
            ? t("جارٍ تجهيز الملف الأصلي…", "Preparing the original…")
            : t("جارٍ قراءة الصفحات باستخدام OCR…", "Reading pages with OCR…")}
        </strong>
        <p className="text-xs leading-5">
          {t(
            "ستظهر النتيجة للمراجعة تلقائيًا. يمكنك مغادرة الصفحة ومتابعة الملف لاحقًا.",
            "Review will open automatically. You can leave and return later.",
          )}
        </p>
      </div>
    );
  if (phase === "paused" || phase === "failed")
    return (
      <div role="alert" className="space-y-2 text-sm">
        <p>
          {phase === "failed"
            ? t(
                "تعذّرت القراءة. الأصل محفوظ ويمكن إعادة المحاولة من الملف.",
                "Reading failed. The original is saved. Retry from the document.",
              )
            : t(
                "تأخر تحديث الحالة. تحقّق من التقدّم دون إرسال الملف مجددًا.",
                "Status update delayed. Check progress without resubmitting.",
              )}
        </p>
        {phase === "paused" && (
          <button
            className={secondaryButtonClass}
            onClick={() => setPhase("reading")}
          >
            <RefreshCw size={15} />
            {t("تحديث الحالة", "Check status")}
          </button>
        )}
        <a className="ms-2 font-bold underline" href={details}>
          {t("فتح المستند", "Open document")}
        </a>
      </div>
    );
  return (
    <div className="space-y-2 text-sm">
      {phase === "confirm" && (
        <p className="font-bold">
          {t(
            "سيُستبدل النص المستخرج لكل الصفحات. سيبقى الأصل محفوظًا. هل تريد المتابعة؟",
            "Replace the extracted text on every page? The original will be retained.",
          )}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button
          className={
            replaceKey && phase === "ready" ? secondaryButtonClass : buttonClass
          }
          disabled={disabled}
          type="button"
          onClick={start}
        >
          <ScanText size={17} />
          {phase === "confirm"
            ? t("تأكيد القراءة", "Confirm OCR")
            : t("تفعيل OCR وقراءة الملف", "Read with OCR")}
        </button>
        {phase === "confirm" && (
          <button className="px-2 font-bold" onClick={() => setPhase("ready")}>
            {t("إلغاء", "Cancel")}
          </button>
        )}
      </div>
      <p className="text-xs leading-5 text-slate-600 dark:text-slate-300">
        {t(
          "يُرسل الأصل إلى Mistral لقراءة كل الصفحات وقد يُستهلك رصيد. يبقى الاعتماد يدويًا.",
          "Sends all pages to Mistral and may use credits. Approval stays manual.",
        )}
      </p>
      {error && (
        <p role="alert" className="text-red-700 dark:text-red-300">
          {error}{" "}
          <Link href={details} className="underline">
            {t("حالة المستند", "Document status")}
          </Link>
        </p>
      )}
    </div>
  );
}
