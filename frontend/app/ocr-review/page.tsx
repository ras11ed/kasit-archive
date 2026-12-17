"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";

import AppShell, { useApp } from "@/components/AppShell";
import OriginalPreview from "@/components/OriginalPreview";
import RichContent, {
  unitLabel,
  type ContentUnit,
} from "@/components/RichContent";
import { TableEditor, type View, type Action } from "@/components/TableEditor";
import { api, buttonClass, Card, formatDate, Notice } from "@/components/ui";

interface PendingDocument {
  id: string;
  revision: number;
  fileName: string;
  fileType: string;
  programName: string;
  createdAt: string;
}

interface ReviewUnit extends ContentUnit {
  score: number | null;
  reasons: string[];
  editable: boolean;
  draftHash: string;
}
function explain(message: string) {
  const reasons: [RegExp, string][] = [
    [
      /Draft changed|Review changed|baseline changed/i,
      "تغيّرت المسودة. انسخ تعديلك وأعد تحميل الصفحة.",
    ],
    [
      /Missing cells|repair missing|uncovered|missing headers/i,
      "أكمل الخانات المفقودة بالترتيب قبل المتابعة. أكّد الخانات الفارغة بشكل صريح.",
    ],
    [
      /row groups/i,
      "لا يمكن الدمج بين مجموعات صفوف مختلفة مثل العناوين والبيانات.",
    ],
    [
      /split intersecting/i,
      "فك الخلايا المدمجة المتقاطعة أولًا، ثم أعد تحديد النطاق.",
    ],
    [
      /column definitions/i,
      "الجدول يحتوي تعريفات أعمدة خاصة تمنع تغيير عدد الأعمدة.",
    ],
    [
      /header references/i,
      "ترتبط الخلايا بعناوين محددة. عدّل العنوان داخل الخلية بدل استبدال صفوف العناوين.",
    ],
    [
      /outside supported bounds/i,
      "لا يمكن حذف آخر صف أو عمود أو تجاوز حجم الجدول المسموح.",
    ],
    [/header layout/i, "طابق عدد مستويات العناوين وعدد الأعمدة مع الجدول."],
    [
      /represented safely/i,
      "أصلح الخانات المفقودة السابقة أولًا حتى تبقى القيم في مواقعها.",
    ],
    [
      /table review required|table boundaries|unsupported table/i,
      "بنية الجدول تحتاج مراجعة إضافية قبل الاعتماد.",
    ],
    [
      /text change would affect/i,
      "التعديل يغيّر حدود جدول. عدّل النص دون حذف الفاصل بينه وبين الجدول.",
    ],
  ];
  return reasons.find(([pattern]) => pattern.test(message))?.[1] ?? message;
}
function ReviewEditor({ doc }: { doc: PendingDocument }) {
  const { t } = useApp();
  const router = useRouter();
  const url = "/api/documents/" + doc.id + "/review";
  const [units, setUnits] = useState<ReviewUnit[]>();
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [version, setVersion] = useState<string | null>(null);
  const [active, setActive] = useState<{ id: string; view: View }>();
  const [busy, setBusy] = useState(false),
    [dirty, mark] = useState(false);
  const [error, setError] = useState("");
  const [issues, setIssues] = useState<Record<string, string>>({});
  type Snapshot = { content: string; signature: string };
  const [past, setPast] = useState<Snapshot[]>([]),
    [future, setFuture] = useState<Snapshot[]>([]);
  const [submitting, setSubmitting] = useState(false);
  useEffect(() => {
    let live = true;
    api<{
      units: ReviewUnit[];
      edits: Record<string, string>;
      version: string | null;
    }>(url)
      .then((r) => {
        if (live) {
          setUnits(r.units);
          setEdits(r.edits ?? {});
          setVersion(r.version ?? null);
        }
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [url]);
  useEffect(() => {
    if (!dirty && !busy) return;
    function leave(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = true;
    }
    function click(e: MouseEvent) {
      if (
        e.target instanceof Element &&
        e.target.closest("a") &&
        !window.confirm(
          t(
            "قد تفقد التعديل غير المحفوظ. مغادرة؟",
            "Leave without saving the current edit?",
          ),
        )
      ) {
        e.preventDefault();
        e.stopPropagation();
      }
    }
    window.addEventListener("beforeunload", leave);
    document.addEventListener("click", click, true);
    return () => {
      window.removeEventListener("beforeunload", leave);
      document.removeEventListener("click", click, true);
    };
  }, [dirty, busy, t]);
  async function send(u: ReviewUnit, action: Action, step = 0) {
    if (busy || submitting) return false;
    const read = action.kind === "read";
    setBusy(true);
    setError("");
    try {
      const view = await api<View>(url, {
        method: "PATCH",
        json: {
          unitId: u.unitId,
          baseHash: u.draftHash,
          version,
          expectedDraftHash: read ? undefined : active?.view.draftHash,
          action,
        },
      });
      if (read) {
        setPast([]);
        setFuture([]);
      } else {
        const old = {
          content: edits[u.unitId] ?? u.content,
          signature: active!.view.signature,
        };
        setPast(step < 0 ? past.slice(0, -1) : [...past, old].slice(-30));
        setFuture(
          step < 0 ? [...future, old] : step > 0 ? future.slice(0, -1) : [],
        );
        setVersion(view.version);
        setEdits({ ...edits, [u.unitId]: view.content });
      }
      setIssues((p) => ({ ...p, [u.unitId]: view.issue }));
      setActive({ id: u.unitId, view });
      mark(false);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  const blocked = dirty || busy || submitting;
  const approve = async () => {
    if (!units || blocked) return;
    setSubmitting(true);
    setError("");
    try {
      await api(url, {
        method: "POST",
        json: {
          version,
          units: units
            .filter((u) => u.editable)
            .map((u) => ({
              unitId: u.unitId,
              baseHash: u.draftHash,
              content: edits[u.unitId] ?? u.content,
            })),
        },
      });
      router.push("/document?docId=" + doc.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSubmitting(false);
    }
  };
  const btn =
    "rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-bold disabled:opacity-40 hover:bg-blue-500/10 dark:border-slate-700";
  return (
    <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="break-all text-xl font-black">{doc.fileName}</h1>
        <span role="status" className="text-xs">
          {busy
            ? t("جارٍ التحديث…", "Updating…")
            : dirty
              ? t("تعديل غير محفوظ", "Unsaved changes")
              : version
                ? t("مسودة شخصية محفوظة", "Personal draft saved")
                : ""}
        </span>
        <button
          onClick={approve}
          disabled={!units || blocked || Object.values(issues).some(Boolean)}
          className={buttonClass}
        >
          {submitting
            ? t("جارٍ الاعتماد…", "Approving…")
            : t("اعتماد وأرشفة", "Approve and archive")}
        </button>
      </div>
      <p className="text-sm text-slate-500">
        {t(
          "طابق القيم مع الأصل، واحفظ التعديلات قبل الاعتماد. سيُفهرس المحتوى المعتمد باسمك.",
          "Compare with the original and save edits before approval. Approved content is indexed under your name.",
        )}
      </p>
      {error && (
        <div className="sticky top-0 z-30" role="alert">
          <Notice>
            {t("تعذّر تنفيذ العملية. ", "Operation failed. ")}
            {t(explain(error), error)}
          </Notice>
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <Card
          title={t("المستند الأصلي", "Original")}
          className="min-w-0 lg:sticky lg:top-4 lg:self-start"
        >
          <OriginalPreview
            id={doc.id}
            fileType={doc.fileType}
            fileName={doc.fileName}
          />
        </Card>
        <div className="min-w-0 space-y-4">
          {!units && !error && <p>{t("جارٍ التحميل…", "Loading…")}</p>}
          {units?.map((unit) => {
            const value = edits[unit.unitId] ?? unit.content;
            const view = active?.id === unit.unitId ? active.view : null;
            return (
              <Card
                key={unit.unitId}
                title={
                  <span>
                    {unitLabel(unit, t)}{" "}
                    {unit.score !== null && (
                      <small className="text-slate-500">
                        {Math.round(unit.score * 100)}%
                      </small>
                    )}{" "}
                    {unit.editable &&
                      (unit.reasons.length > 0 ||
                        (unit.score !== null && unit.score < 0.85)) && (
                        <small className="text-amber-600">
                          {t("راجع الأصل", "Check original")}
                        </small>
                      )}{" "}
                    {value !== unit.content && (
                      <small className="text-blue-600">
                        {t("معدّل", "Edited")}
                      </small>
                    )}
                  </span>
                }
                actions={
                  unit.editable &&
                  unit.contentFormat !== "structured_cells" && (
                    <button
                      disabled={blocked}
                      className={btn}
                      onClick={() =>
                        view
                          ? setActive(undefined)
                          : send(unit, { kind: "read" })
                      }
                    >
                      {view ? t("معاينة", "Preview") : t("تحرير", "Edit")}
                    </button>
                  )
                }
              >
                {view ? (
                  <fieldset
                    className="min-w-0 space-y-3"
                    disabled={busy || submitting}
                  >
                    <div className="flex flex-wrap gap-2">
                      <button
                        className={btn}
                        disabled={dirty || !past.length}
                        onClick={() =>
                          send(unit, { kind: "history", ...past.at(-1) }, -1)
                        }
                      >
                        {t("تراجع", "Undo")}
                      </button>
                      <button
                        className={btn}
                        disabled={dirty || !future.length}
                        onClick={() =>
                          send(unit, { kind: "history", ...future.at(-1) }, 1)
                        }
                      >
                        {t("إعادة", "Redo")}
                      </button>
                    </div>
                    <TableEditor
                      key={unit.unitId}
                      view={view}
                      send={(a) => send(unit, a)}
                      dirty={dirty}
                      mark={mark}
                    />
                  </fieldset>
                ) : (
                  <>
                    {issues[unit.unitId] && (
                      <Notice>
                        {t(explain(issues[unit.unitId]), issues[unit.unitId])}
                      </Notice>
                    )}
                    {unit.contentFormat === "structured_cells" && (
                      <p className="text-xs">
                        {t(
                          "ورقة بيانات للعرض فقط. هذا التنسيق لا يدعم عمليات محرر الجداول.",
                          "Worksheet preview only. This format does not support table operations.",
                        )}
                      </p>
                    )}
                    <div className="max-h-[70vh] overflow-auto">
                      <RichContent
                        content={value}
                        format={unit.contentFormat}
                      />
                    </div>
                  </>
                )}
              </Card>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function Review({ docId }: { docId: string | null }) {
  const { t, lang } = useApp();
  const router = useRouter();
  const [pending, setPending] = useState<PendingDocument[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api<{ documents: PendingDocument[] }>(
      "/api/documents?status=pending_review&view=review",
    )
      .then(({ documents }) => {
        setPending(documents);
        if (!docId && documents[0])
          router.replace(`/ocr-review?docId=${documents[0].id}`);
      })
      .catch((e) => setError(e.message));
  }, [docId, router]);

  const selected = pending?.find((d) => d.id === docId);

  return (
    <div className="space-y-4">
      <details
        className="rounded-xl border border-slate-200 p-3 dark:border-slate-700"
        open={!selected}
      >
        <summary className="cursor-pointer text-sm font-bold">
          {t("قائمة الانتظار", "Review queue")} ({pending?.length ?? 0})
        </summary>
        <h2 className="text-sm font-extrabold text-slate-500">
          {t("بانتظار المراجعة", "Awaiting review")}
        </h2>
        {pending === null && (
          <p className="text-sm text-slate-500">
            {t("جاري التحميل…", "Loading…")}
          </p>
        )}
        {pending?.length === 0 && (
          <p className="text-sm text-slate-500">
            {t("لا توجد مستندات بانتظار المراجعة.", "Nothing awaiting review.")}
          </p>
        )}
        {pending?.map((d) => (
          <Link
            key={d.id}
            href={`/ocr-review?docId=${d.id}`}
            className={`block rounded-xl border p-3 text-sm ${
              d.id === docId
                ? "border-blue-600 bg-blue-50 dark:bg-blue-950"
                : "border-slate-200 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900"
            }`}
          >
            <div className="truncate font-bold">
              {d.fileName} · {t("إصدار", "v")} {d.revision}
            </div>
            <div className="truncate text-xs text-slate-500">
              {d.programName} · {formatDate(d.createdAt, lang)}
            </div>
          </Link>
        ))}
      </details>

      <div className="min-w-0">
        {error && <Notice>{error}</Notice>}
        {selected && <ReviewEditor key={selected.id} doc={selected} />}
        {docId && pending && !selected && (
          <Notice tone="info">
            {t(
              "هذا المستند ليس بانتظار المراجعة.",
              "This document is not awaiting review.",
            )}{" "}
            <Link href={`/document?docId=${docId}`} className="underline">
              {t("عرض المستند", "View document")}
            </Link>
          </Notice>
        )}
      </div>
    </div>
  );
}

function ReviewPage() {
  return (
    <AppShell>
      <Review docId={useSearchParams().get("docId")} />
    </AppShell>
  );
}

export default function Page() {
  return (
    <Suspense>
      <ReviewPage />
    </Suspense>
  );
}
