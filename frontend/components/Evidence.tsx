"use client";
import { useEffect, useState } from "react";
import { percent } from "@/lib/readiness";
import Link from "next/link";
import {
  ClipboardCheck,
  FileDown,
  Plus,
  Sparkles,
  FileText,
  ChevronDown,
  RefreshCw,
} from "lucide-react";
import { useApp } from "./AppShell";
import {
  api,
  buttonClass,
  secondaryButtonClass,
  inputClass,
  Notice,
} from "./ui";

type Member = { id: string; name: string; program: string };
type Source = Member & { revision: number; approved: string };
type Item = {
  id: string;
  program: string;
  standard: string;
  title: string;
  notes: string;
  seq: number;
  year: string;
  term: string;
  owner: string | null;
  assignee: string | null;
  due: string | null;
  updated: string;
  sources: Source[];
};
type Data = {
  programs: { id: string; name: string; department: string; manage: boolean }[];
  items: Item[];
  files: Source[];
  people: Member[];
  today: string;
};
const sourceLabel = (f: Source) =>
  f.name + " · v" + f.revision + " · " + f.approved.slice(0, 10);
const link = (f: Source) => "/document?docId=" + f.id;
const unique = (list: string[]) => [...new Set(list)];

export default function Evidence({
  report = false,
  missing = false,
}: {
  report?: boolean;
  missing?: boolean;
}) {
  const { lang, t } = useApp();
  const [data, setData] = useState<Data>();
  const [program, setProgram] = useState("");
  const [period, setPeriod] = useState("");
  const [gaps, setGaps] = useState(missing);
  const [edit, setEdit] = useState<Item | "new">();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const ctrl = new AbortController();
    api<Data>("/api/quality", { signal: ctrl.signal })
      .then(setData)
      .catch((e) => {
        if (!ctrl.signal.aborted) setError(e.message);
      });
    return () => ctrl.abort();
  }, []);
  async function run(op?: object) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (op) await api("/api/quality", { method: "POST", json: op });
      if (edit === "new") {
        setPeriod("");
        setGaps(false);
      }
      setEdit(undefined);
      setData(await api<Data>("/api/quality", { cache: "no-store" }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  if (!data)
    return error ? (
      <Notice>
        {error}{" "}
        <button onClick={() => run()}>{t("إعادة المحاولة", "Retry")}</button>
      </Notice>
    ) : (
      <p role="status">{t("جارٍ تحميل الأدلة…", "Loading evidence…")}</p>
    );
  const { items, programs, people, files, today } = data;
  const selected = programs.find((p) => p.id === program);
  const managers = programs.filter((p) => p.manage);
  const name = (i: Item) =>
    programs.find((p) => p.id === i.program)?.name ?? "";
  const term = (v: string) =>
    v === "1"
      ? t("الأول", "First")
      : v === "2"
        ? t("الثاني", "Second")
        : t("الصيفي", "Summer");
  const key = (i: Item) => i.year + " / " + term(i.term);
  const inPeriod = items.filter(
    (i) => !period || i.year + "/" + i.term === period,
  );
  const rows = inPeriod.filter((i) => !program || i.program === program);
  const visible = rows.filter((i) => !gaps || !i.sources.length);
  const late = (i: Item) => !i.sources.length && !!i.due && i.due < today;
  const status = (i: Item) =>
    i.sources.length
      ? t("متوفر", "Available")
      : late(i)
        ? t("متأخر", "Overdue")
        : t("ناقص", "Missing");
  const total = rows.length,
    done = rows.filter((i) => i.sources.length).length;
  const coverage = t("اكتمال الأدلة المسجّلة", "Evidence coverage");
  const disclaimer = t(
    "يُحسب كل متطلب مرة واحدة بوجود ملف معتمد ومفهرس. النسبة لا تعني اعتمادًا رسميًا.",
    "Each requirement counts once with a published, indexed file. Coverage does not indicate formal accreditation.",
  );
  const groups = program
    ? [selected?.department ?? ""]
    : unique(programs.map((p) => p.department));
  const summary = groups.map((code) => ({
    code,
    entries: rows.filter((i) =>
      programs.some((p) => p.id === i.program && p.department === code),
    ),
  }));
  const current = edit === "new" ? undefined : edit;
  const start =
    Number(today.slice(0, 4)) - (Number(today.slice(5, 7)) < 9 ? 1 : 0);
  const missingName = t("غير محدد", "Unassigned");
  const exportDoc = async () => {
    setBusy(true);
    setError("");
    try {
      const fresh = await api<Data>("/api/quality", { cache: "no-store" });
      if (
        JSON.stringify(fresh.items) !== JSON.stringify(items) ||
        JSON.stringify(fresh.programs) !== JSON.stringify(programs) ||
        fresh.today !== today
      ) {
        setData(fresh);
        setError(
          t(
            "تغيّرت الأدلة أو الصلاحيات. راجع الأرقام المحدّثة ثم أعد التنزيل.",
            "Evidence or access changed. Review the updated coverage and download again.",
          ),
        );
        return;
      }
      const { exportAnswer } = await import("@/lib/export-answer");
      await exportAnswer(
        t("فِكر • تقرير أدلة الجودة", "Fikr • Quality evidence"),
        [
          [
            selected?.name ?? t("البرامج المتاحة لي", "My accessible programs"),
            period || t("كل الفصول", "All terms"),
            today,
          ],
          [coverage, percent(rows), done + " / " + total, disclaimer],
          [
            gaps
              ? t("تفاصيل النواقص فقط", "Missing items only")
              : t("جميع المتطلبات", "All requirements"),
          ],
          ...summary.map((g) => [
            g.code,
            percent(g.entries),
            String(g.entries.length),
            t("متطلبات", "requirements"),
          ]),
          ...visible.flatMap((i) => [
            [i.standard, i.title, name(i), key(i), status(i)],
            [i.owner ?? missingName, i.due ?? "—", i.notes],
            ...i.sources.map((f) => [
              sourceLabel(f),
              location.origin + link(f),
            ]),
          ]),
        ],
        lang === "ar",
      );
    } catch {
      setError(t("تعذّر تنزيل التقرير", "Download failed"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="min-w-0 space-y-4 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        {report ? (
          <Link
            className="font-bold text-blue-600 dark:text-blue-300"
            href="/quality"
          >
            {t("إدارة أدلة الجودة", "Manage evidence")} ↗
          </Link>
        ) : (
          <h1 className="flex items-center gap-2 text-2xl font-extrabold">
            <ClipboardCheck className="text-blue-600" />
            {t("أدلة الجودة", "Quality evidence")}
          </h1>
        )}
        <button
          className="ms-auto rounded-lg p-2 hover:bg-blue-100 dark:hover:bg-slate-800"
          disabled={busy}
          aria-label={t("تحديث", "Refresh")}
          onClick={() => run()}
        >
          <RefreshCw size={16} />
        </button>
        {!report && !!managers.length && (
          <button
            className={buttonClass}
            disabled={busy}
            onClick={() => {
              setEdit("new");
              setError("");
            }}
          >
            <Plus size={17} />
            {t("إضافة متطلب", "Add requirement")}
          </button>
        )}
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <select
          aria-label={t("البرنامج", "Program")}
          className={inputClass + " min-w-0"}
          value={program}
          onChange={(e) => {
            setProgram(e.target.value);
            setEdit(undefined);
          }}
        >
          <option value="">
            {t("كل البرامج المتاحة لي", "All accessible programs")}
          </option>
          {programs.map((p) => (
            <option key={p.id} value={p.id}>
              {p.department} · {p.name}
            </option>
          ))}
        </select>
        <select
          aria-label={t("الفصل", "Term")}
          className={inputClass}
          value={period}
          onChange={(e) => {
            setPeriod(e.target.value);
            setEdit(undefined);
          }}
        >
          <option value="">
            {t("كل السنوات والفصول", "All years and terms")}
          </option>
          {unique(items.map((i) => i.year + "/" + i.term))
            .sort()
            .reverse()
            .map((k) => (
              <option key={k} value={k}>
                {k.split("/")[0]} · {term(k.split("/")[1])}
              </option>
            ))}
        </select>
      </div>
      {error && <Notice>{error}</Notice>}
      {edit && (
        <form
          key={current?.id ?? "new"}
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const values = {
              title: f.get("title"),
              notes: f.get("notes"),
              due: f.get("due") || null,
              assignee: f.get("assignee") || null,
            };
            void run(
              current
                ? {
                    ...values,
                    action: "edit",
                    id: current.id,
                    seq: current.seq,
                  }
                : {
                    ...values,
                    action: "create",
                    program,
                    standard: f.get("standard"),
                    year: f.get("year"),
                    term: f.get("term"),
                  },
            );
          }}
          className="space-y-4 rounded-2xl border border-blue-200 bg-white p-5 dark:border-blue-900 dark:bg-slate-900"
        >
          <fieldset
            disabled={busy}
            className="grid gap-3 sm:grid-cols-2 [&_label]:min-w-0 [&_label]:font-bold"
          >
            {!current && (
              <>
                <label>
                  {t("البرنامج", "Program")}
                  <select
                    required
                    className={inputClass}
                    value={selected?.manage ? program : ""}
                    onChange={(e) => setProgram(e.target.value)}
                  >
                    <option value="">
                      {t("اختر البرنامج", "Select a program")}
                    </option>
                    {managers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {t("المعيار", "Standard")}
                  <input
                    required
                    name="standard"
                    list="standards"
                    maxLength={300}
                    className={inputClass}
                  />
                  <datalist id="standards">
                    {unique(rows.map((i) => i.standard)).map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </datalist>
                </label>
                <label>
                  {t("السنة الأكاديمية", "Academic year")}
                  <input
                    required
                    name="year"
                    dir="ltr"
                    defaultValue={
                      period.split("/")[0] || start + "-" + (start + 1)
                    }
                    pattern="20[0-9]{2}-20[0-9]{2}"
                    className={inputClass}
                  />
                </label>
                <label>
                  {t("الفصل", "Term")}
                  <select
                    className={inputClass}
                    name="term"
                    defaultValue={period.split("/")[1] || "1"}
                  >
                    {["1", "2", "3"].map((n) => (
                      <option key={n} value={n}>
                        {term(n)}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}
            <label>
              {t("الدليل المطلوب", "Required evidence")}
              <input
                required
                className={inputClass}
                name="title"
                maxLength={300}
                defaultValue={current?.title}
              />
            </label>
            <label>
              {t("المسؤول", "Owner")}
              <select
                key={current?.program ?? program}
                className={inputClass}
                name="assignee"
                defaultValue={current?.assignee ?? ""}
              >
                <option value="">{missingName}</option>
                {people
                  .filter((p) => p.program === (current?.program ?? program))
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              {t("الموعد النهائي", "Due date")}
              <input
                className={inputClass}
                name="due"
                type="date"
                defaultValue={current?.due ?? ""}
              />
            </label>
            <label>
              {t("ملاحظات وإجراءات", "Notes and actions")}
              <textarea
                className={inputClass}
                name="notes"
                maxLength={2000}
                defaultValue={current?.notes}
              />
            </label>
          </fieldset>
          <button className={buttonClass} disabled={busy}>
            {t("حفظ", "Save")}
          </button>
          <button
            className="ms-5"
            type="button"
            onClick={() => setEdit(undefined)}
          >
            {t("إلغاء", "Cancel")}
          </button>
        </form>
      )}
      <div className="rounded-2xl bg-linear-to-br from-blue-950 via-blue-800 to-indigo-700 p-5 text-white shadow-md">
        <div className="flex flex-wrap items-center gap-3">
          <Sparkles className="text-cyan-200" />
          <strong>
            {t("فِكر", "Fikr")} · {coverage}
          </strong>
          <button
            disabled={!visible.length || busy}
            className="ms-auto inline-flex items-center gap-2 rounded-lg bg-white/15 px-3 py-2 text-xs font-bold hover:bg-white/25 disabled:opacity-50"
            onClick={exportDoc}
          >
            <FileDown size={15} />
            {t("تقرير Word", "Word report")}
          </button>
        </div>
        <div className="my-4 flex flex-wrap items-baseline gap-4">
          <b dir="ltr" className="text-4xl">
            {percent(rows)}
          </b>
          <span>
            {done} / {total} {t("مكتمل", "covered")}
          </span>
          <span>
            {total - done} {t("ناقص", "missing")}
          </span>
          <span>
            {rows.filter(late).length} {t("متأخر", "overdue")}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {summary.map((g) => (
            <div key={g.code}>
              <div dir="ltr" className="mb-1 flex justify-between text-xs">
                <b>{g.code}</b>
                {percent(g.entries)}
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-white/20">
                <div
                  className="h-full rounded-full bg-cyan-300"
                  style={{ width: g.entries.length ? percent(g.entries) : 0 }}
                />
              </div>
            </div>
          ))}
        </div>
        <p className="mt-4 text-xs leading-6 text-blue-100">{disclaimer}</p>
      </div>
      <div className="flex gap-2">
        {[false, true].map((v) => (
          <button
            key={String(v)}
            aria-pressed={v === gaps}
            onClick={() => setGaps(v)}
            className={
              secondaryButtonClass +
              (v === gaps
                ? " bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200"
                : "")
            }
          >
            {v ? t("النواقص", "Missing") : t("الكل", "All")}
          </button>
        ))}
      </div>
      {!visible.length && (
        <p className="rounded-2xl border border-dashed border-slate-300 p-6 text-center">
          {total
            ? t(
                "كل المتطلبات المسجلة لها أدلة.",
                "All listed requirements have evidence.",
              )
            : t(
                "لا توجد متطلبات مسجلة لهذا النطاق. لا تتوفر نسبة بعد.",
                "No requirements recorded for this scope. Coverage unavailable.",
              )}
        </p>
      )}
      {visible.map((i) => {
        const manage =
          !report && programs.find((p) => p.id === i.program)?.manage;
        const available = files.filter(
          (f) =>
            f.program === i.program && !i.sources.some((s) => s.id === f.id),
        );
        const ref = { id: i.id, seq: i.seq };
        return (
          <details
            key={i.id}
            className="group rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-700 dark:bg-slate-900"
          >
            <summary className="flex items-center gap-3">
              <div className="min-w-0 flex-1 space-y-1 wrap-anywhere">
                <div className="text-xs font-bold text-blue-700 dark:text-blue-300">
                  {i.standard} · {name(i)} · {key(i)}
                </div>
                <h3 className="font-extrabold">{i.title}</h3>
                <div className="text-xs text-slate-500 dark:text-slate-300">
                  {i.owner ?? missingName} ·{" "}
                  <bdi>{i.due ?? t("بدون موعد", "No deadline")}</bdi>
                </div>
              </div>
              <b
                className={
                  i.sources.length
                    ? "text-emerald-700 dark:text-emerald-300"
                    : late(i)
                      ? "text-red-600 dark:text-red-300"
                      : "text-amber-700 dark:text-amber-300"
                }
              >
                {status(i)}
              </b>
              <ChevronDown size={16} className="group-open:rotate-180" />
            </summary>
            <div className="mt-4 space-y-3 border-t border-slate-200 pt-3 dark:border-slate-700">
              <p className="whitespace-pre-wrap wrap-anywhere">{i.notes}</p>
              {i.sources.map((f) => (
                <div key={f.id} className="flex items-center gap-2">
                  <FileText size={16} />
                  <Link
                    className="min-w-0 flex-1 wrap-anywhere text-blue-600 underline dark:text-blue-300"
                    href={link(f)}
                  >
                    <bdi>{sourceLabel(f)}</bdi>
                  </Link>
                  {manage && (
                    <button
                      disabled={busy}
                      onClick={() => {
                        if (
                          confirm(
                            t(
                              "فك الربط فقط؟ سيبقى المستند في الأرشيف.",
                              "Remove link and keep the document?",
                            ),
                          )
                        )
                          void run({
                            ...ref,
                            action: "unlink",
                            documentId: f.id,
                          });
                      }}
                    >
                      {t("فك الربط", "Unlink")}
                    </button>
                  )}
                </div>
              ))}
              {manage && available.length > 0 && (
                <form
                  className="flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void run({
                      ...ref,
                      action: "link",
                      documentId: new FormData(e.currentTarget).get("file"),
                    });
                  }}
                >
                  <select
                    required
                    className={inputClass + " min-w-0"}
                    name="file"
                    aria-label={t("الدليل", "Evidence")}
                    defaultValue=""
                  >
                    <option value="">
                      {t("اختر مستندًا معتمدًا", "Choose published evidence")}
                    </option>
                    {available.map((f) => (
                      <option value={f.id} key={f.id}>
                        {sourceLabel(f)}
                      </option>
                    ))}
                  </select>
                  <button disabled={busy} className={buttonClass}>
                    {t("ربط", "Link")}
                  </button>
                </form>
              )}
              {manage && !available.length && (
                <p>
                  {t(
                    "لا يوجد مستند مفهرس آخر لهذا البرنامج.",
                    "No other indexed document in this program.",
                  )}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-4 text-xs">
                <span>
                  {t("آخر تعديل", "Updated")} · {i.updated.slice(0, 10)}
                </span>
                {manage && (
                  <>
                    <button
                      className="font-bold text-blue-600 dark:text-blue-300"
                      onClick={() => {
                        setEdit(i);
                        document.querySelector("main")?.scrollTo({ top: 0 });
                      }}
                    >
                      {t("تعديل", "Edit")}
                    </button>
                    <button
                      disabled={busy}
                      className="text-red-600 dark:text-red-300"
                      onClick={() => {
                        if (
                          confirm(
                            t(
                              "استبعاد المتطلب من حساب الجاهزية؟",
                              "Exclude requirement from coverage?",
                            ),
                          )
                        )
                          void run({ ...ref, action: "retire" });
                      }}
                    >
                      {t("استبعاد", "Exclude")}
                    </button>
                  </>
                )}
              </div>
            </div>
          </details>
        );
      })}
    </section>
  );
}
