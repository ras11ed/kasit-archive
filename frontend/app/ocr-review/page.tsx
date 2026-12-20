"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";

import AppShell, { useApp } from "@/components/AppShell";
import { emptyPages, hasText } from "@/lib/extraction";
import OcrRecovery from "@/components/OcrRecovery";
import { FileWarning, XCircle } from "lucide-react";
import OriginalPreview from "@/components/OriginalPreview";
import RichContent, {
  unitLabel,
  type ContentUnit,
} from "@/components/RichContent";
import { TableEditor, type View, type Action } from "@/components/TableEditor";
import { api, ApiError, buttonClass, Card, formatDate, Notice } from "@/components/ui";

interface PendingDocument {
  isMine:boolean;
  uploadedBy:string;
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
function ReviewEditor({
  doc,
  onReady,
}: {
  doc: PendingDocument;
  onReady: () => void;
}) {
  const { t } = useApp();
  const router = useRouter();
  const url = "/api/documents/" + doc.id + "/review";
  const [confirmed, setConfirmed] = useState("");
  const [recovering, setRecovering] = useState(false);
  const [retryInfo, setRetryInfo] = useState<{
    canRecover: boolean;
    replaceKey?: string;
  }>();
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
  const cancelDialog = useRef<HTMLDialogElement>(null);
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  useEffect(() => {
    let live = true;
    api<{
      canRecover: boolean;
      replaceKey?: string;
      units: ReviewUnit[];
      edits: Record<string, string>;
      version: string | null;
    }>(url)
      .then((r) => {
        if (live) {
          setRetryInfo({ canRecover: r.canRecover, replaceKey: r.replaceKey });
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
    if (busy || submitting || recovering || cancelling) return false;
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
  const spreadsheet = /\.(csv|xlsx)$/i.test(doc.fileName);
  const pdf = /\.pdf$/i.test(doc.fileName);
  const blanks = emptyPages(units ?? [], edits);

  const empty = units?.length === blanks.length;
  const needsCheck = pdf && blanks.length > 0 && !empty;
  const blocked = dirty || busy || submitting || recovering || cancelling;
  const noApproval =
    blocked ||
    empty ||
    (needsCheck && confirmed !== blanks.join(",")) ||
    Object.values(issues).some(Boolean);
  async function cancelUpload() {
    if (!doc.isMine || busy || submitting || recovering || cancelling) return;
    setCancelling(true);
    setCancelError("");
    try {
      await api(url, { method: "DELETE", json: { cancelUpload: true, version } });
      mark(false);
      cancelDialog.current?.close();
      router.replace("/ocr-review?cancelled=1");
    } catch (e) {
      setCancelling(false);
      setCancelError(e instanceof ApiError && e.status === 409
        ? t("تغيّرت حالة الملف أو صلاحياتك، أو توجد مسودة لمراجع آخر. حدّث القائمة للتحقق قبل المحاولة مجددًا.",
            "The file or your access changed, or another reviewer has a draft. Refresh the queue to check.")
        : t("تعذّر تأكيد الإلغاء. تحقّق من قائمة المراجعة.", "Could not confirm cancellation. Check the review queue."));
    }
  }

  const approve = async () => {
    if (!units || noApproval) return;
    setSubmitting(true);
    setError("");
    try {
      await api(url, {
        method: "POST",
        json: {
          version,
          confirmedBlankPages: needsCheck ? blanks : [],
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
        <h1
          dir="auto"
          className="min-w-0 flex-1 basis-60 wrap-anywhere text-xl font-black"
        >
          {doc.fileName}
        </h1>
        <span role="status" className="text-xs">
          {busy
            ? t("جارٍ التحديث…", "Updating…")
            : dirty
              ? t("تعديل غير محفوظ", "Unsaved changes")
              : version
                ? t("مسودة شخصية محفوظة", "Personal draft saved")
                : ""}
        </span>
        {doc.isMine && <>
          <button type="button" disabled={busy || submitting || recovering || cancelling}
            className="inline-flex items-center gap-2 rounded-xl border border-rose-200 px-4 py-2.5 text-sm font-bold text-rose-700 hover:bg-rose-50 disabled:opacity-50 dark:border-rose-800 dark:text-rose-300 dark:hover:bg-rose-950"
            onClick={() => { setCancelError(""); cancelDialog.current?.showModal(); }}>
            <XCircle size={17} aria-hidden />{t("إلغاء الرفع", "Cancel upload")}
          </button>
          <dialog ref={cancelDialog} aria-labelledby="cancel-title" aria-describedby="cancel-details"
            onCancel={e => { if (cancelling) e.preventDefault(); }}
            className="fixed inset-0 m-auto w-[min(28rem,92vw)] rounded-2xl bg-white p-6 text-start text-slate-900 shadow-xl backdrop:bg-slate-950/50 dark:bg-slate-900 dark:text-white">
            <h2 id="cancel-title" className="text-xl font-black">{t("إلغاء رفع الملف؟", "Cancel this upload?")}</h2>
            <div id="cancel-details" className="my-4 space-y-2 text-sm leading-7">
              <bdi className="block font-bold wrap-anywhere">{doc.fileName}</bdi>
              <p>{t("ستُحذف هذه النسخة وجميع تعديلاتك نهائيًا من كل التخصصات المحددة، ولن تنتقل إلى سلة المحذوفات.",
                "This upload and your edits will be permanently removed from all selected programs, without going to Trash.")}</p>
              {doc.revision > 1 && <p className="font-bold">{t("سيبقى الإصدار المعتمد السابق محفوظًا.", "The previous approved version will be kept.")}</p>}
            </div>
            {cancelError && <p role="alert" className="mb-4 text-sm text-rose-600 dark:text-rose-300">{cancelError}</p>}
            <div className="flex flex-wrap justify-end gap-3">
              <button type="button" className={btn} disabled={cancelling} onClick={() => cancelDialog.current?.close()}>
                {t("متابعة المراجعة", "Keep reviewing")}
              </button>
              <button type="button" className={buttonClass + " bg-rose-700! hover:bg-rose-800!"} disabled={cancelling} onClick={cancelUpload}>
                {cancelling ? t("جارٍ الإلغاء…", "Cancelling…") : t("نعم، ألغِ الرفع", "Yes, cancel upload")}
              </button>
            </div>
          </dialog>
        </>}
        <button
          onClick={approve}
          disabled={!units || noApproval}
          className={buttonClass}
        >
          {submitting
            ? t("جارٍ الاعتماد…", "Approving…")
            : doc.isMine?t("اعتماد وأرشفة ملفي","Approve my file"):t("اعتماد وأرشفة", "Approve and archive")}
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs font-bold leading-6">
        <span className="rounded-lg bg-blue-100 px-3 py-1 text-blue-800 dark:bg-blue-950 dark:text-blue-200">{doc.isMine?t("رفعتَه أنت · يمكنك اعتماده مباشرة","Your upload · ready for your approval"):t("مراجعة إشرافية","Supervisor review")+" · "+doc.uploadedBy}</span>
        <span className="min-w-0 wrap-anywhere text-slate-600 dark:text-slate-300">{t("وجهة الأرشفة","Archive destination")} · <bdi>{doc.programName}</bdi></span>
      </div>
      <p className="text-sm text-slate-500">
        {t(
          "طابق القيم مع الأصل، واحفظ التعديلات قبل الاعتماد. سيُفهرس المحتوى المعتمد باسمك.",
          "Compare with the original and save edits before approval. Approved content is indexed under your name.",
        )}
      </p>
      {units && !recovering && (empty || blanks.length > 0) && (
        <section
          className="flex flex-wrap items-start gap-4 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100"
          role="status"
        >
          <FileWarning className="shrink-0" size={22} />
          <div className="min-w-0 flex-1 basis-60 space-y-2 text-sm leading-6">
            <h2 className="font-extrabold">
              {!units.length
                ? t("نتيجة الاستخراج غير متاحة", "Extraction unavailable")
                : empty
                  ? t("لم يُستخرج نص من المستند", "No text was extracted")
                  : t("صفحات بلا نص مستخرج", "Pages without extracted text")}
            </h2>
            {pdf && blanks.length > 0 && (
              <p>
                {t("الصفحات", "Pages")}{" "}
                <bdi className="wrap-anywhere">{blanks.join(", ")}</bdi> ·{" "}
                {t("من أصل", "out of")} {units.length}
              </p>
            )}
            <p>
              {pdf
                ? t(
                    "قارن الصفحات بالأصل. إذا ظهر نص داخل صورة، استخدم التعرّف الضوئي لقراءته.",
                    "Compare against the original. If text appears inside an image, use OCR to read it.",
                  )
                : t(
                    "تحقّق من الملف الأصلي قبل المتابعة.",
                    "Check the original file before continuing.",
                  )}
            </p>
            {pdf && version && (
              <p className="font-bold">
                {t(
                  "المسودة محفوظة. إعادة الاستخراج معطّلة لحماية التعديلات.",
                  "Saved edits are protected. Re-extraction is unavailable while a draft exists.",
                )}
              </p>
            )}
            {needsCheck && (
              <label className="flex items-start gap-2 font-bold">
                <input
                  type="checkbox"
                  disabled={blocked}
                  className="mt-1.5 accent-blue-600"
                  checked={confirmed === blanks.join(",")}
                  onChange={(e) =>
                    setConfirmed(e.target.checked ? blanks.join(",") : "")
                  }
                />
                {t(
                  "راجعت الأصل وأؤكد أن هذه الصفحات لا تحتوي على نص مطلوب.",
                  "I checked the original. These pages contain no required text.",
                )}
              </label>
            )}
          </div>
        </section>
      )}
      {units && pdf && !version && retryInfo?.canRecover && (
        <div className="rounded-2xl border border-blue-200 bg-white p-4 dark:border-blue-900 dark:bg-slate-900">
          {!recovering && !empty && !blanks.length && (
            <p className="mb-2 text-sm font-bold">
              {t("النص ناقص أو غير مقروء؟", "Text missing or unreadable?")}
            </p>
          )}
          <OcrRecovery
            id={doc.id}
            replaceKey={retryInfo.replaceKey}
            onLock={setRecovering}
            onReady={onReady}
            disabled={blocked}
          />
        </div>
      )}
      {pdf && units && !version && retryInfo?.canRecover === false && empty && (
        <Notice>
          {t(
            "تعذّرت إعادة القراءة لحماية مسودة محفوظة أو إصدار مبني على نص معتمد.",
            "Re-extraction is locked to protect saved drafts or a revision of approved text.",
          )}
        </Notice>
      )}
      {error && (
        <div className="sticky top-0 z-30" role="alert">
          <Notice>
            {t("تعذّر تنفيذ العملية. ", "Operation failed. ")}
            {t(explain(error), error)}
          </Notice>
        </div>
      )}
      <div className={spreadsheet ? "min-w-0 space-y-3" : "grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]"}>
        {spreadsheet ? (
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm wrap-anywhere">
            <span className="text-slate-600 dark:text-slate-300">{t("معاينة للقراءة فقط · مرّر أفقيًا لرؤية بقية الأعمدة", "Read-only preview · Scroll horizontally for more columns")}</span>
            <OriginalPreview id={doc.id} fileType={doc.fileType} fileName={doc.fileName} />
          </div>
        ) : <Card
          title={t("المستند الأصلي", "Original")}
          className="min-w-0 lg:sticky lg:top-4 lg:self-start"
        >
          <OriginalPreview
            id={doc.id}
            fileType={doc.fileType}
            fileName={doc.fileName}
          />
        </Card>}
        <div className="min-w-0 space-y-4">
          {!units && !error && <p>{t("جارٍ التحميل…", "Loading…")}</p>}
          {!recovering &&
            units?.map((unit) => {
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
                            {unit.reasons.includes("table_grid_mismatch")
                              ? t(
                                  "راجع الجدول مع الأصل، قد تكون بعض الصفوف أو الأعمدة أو الخلايا ناقصة أو مدمجة.",
                                  "Check the original table for missing or merged rows, columns or cells.",
                                )
                              : t("راجع الأصل", "Check original")}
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
                      disabled={busy || submitting || recovering || cancelling}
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
                      <div className={unit.contentFormat === "structured_cells" ? "min-w-0" : "max-h-[70vh] overflow-auto"}>
                        {hasText(value) ? (
                          <RichContent
                            content={value}
                            format={unit.contentFormat}
                          />
                        ) : (
                          <p className="rounded-xl border border-dashed border-slate-300 p-4 text-center text-sm text-slate-500 dark:text-slate-300">
                            {t(
                              "لا يوجد نص مستخرج هنا. راجع الأصل.",
                              "No text extracted here. Check the original.",
                            )}
                          </p>
                        )}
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
  const cancelled = useSearchParams().get("cancelled") === "1" && !docId;
  const router = useRouter();
  const [pending, setPending] = useState<PendingDocument[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    api<{ documents: PendingDocument[] }>(
      "/api/documents?status=pending_review&view=review",
    )
      .then(({ documents }) => {
        if (!live) return;
        setError("");
        setPending(documents);
        if (!docId && !cancelled && documents[0])
          router.replace(`/ocr-review?docId=${documents[0].id}`);
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [docId, router, cancelled]);

  const [cycle, setCycle] = useState(0);
  const selected = pending?.find((d) => d.id === docId);

  return (
    <div className="space-y-4">
      {cancelled && <Notice tone="info">{t("تم إلغاء الرفع وإزالة النسخة من قائمة المراجعة.", "Upload cancelled and removed from review.")} <Link className="font-bold underline" href="/upload">{t("رفع ملف آخر", "Upload another file")}</Link></Notice>}
      <details
        className="rounded-xl border border-slate-200 p-3 dark:border-slate-700"
        open={!selected}
      >
        <summary className="cursor-pointer text-sm font-bold">
          {t("قائمة المراجعة", "Review queue")} ({pending?.length ?? 0})
          {pending?.some(d=>d.isMine)&&<span className="ms-3 rounded-full bg-blue-100 px-3 py-1 text-xs text-blue-800 dark:bg-blue-950 dark:text-blue-200">{t("ملفاتي","My uploads")} · {pending.filter(d=>d.isMine).length}</span>}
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
            className={`mt-2 block rounded-xl border p-3 text-sm ${
              d.id === docId
                ? "border-blue-600 bg-blue-50 dark:bg-blue-950"
                : "border-slate-200 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900"
            }`}
          >
            <div className="truncate font-bold">
              {d.fileName} · {t("إصدار", "v")} {d.revision}
            </div>
            <div className="truncate text-xs text-slate-500">
              {d.isMine?t("ملفي","My upload"):d.uploadedBy} · {d.programName} · {formatDate(d.createdAt, lang)}
            </div>
          </Link>
        ))}
      </details>

      <div className="min-w-0">
        {error && <Notice>{error}</Notice>}
        {selected && (
          <ReviewEditor
            key={selected.id + ":" + cycle}
            doc={selected}
            onReady={() => setCycle((x) => x + 1)}
          />
        )}
        {docId && pending && !selected && (
          <Notice tone="info">
            {t(
              "هذا المستند غير متاح لك للمراجعة حاليًا.",
              "This document is not currently available for your review.",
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
