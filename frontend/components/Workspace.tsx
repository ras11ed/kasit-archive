"use client";
import {
  placement,
  courseFollowUp,
  supportingEvidence,
} from "@/lib/quality-templates";
import { useState, useEffect, type FormEvent } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ArrowUpRight,
  Clock3,
  FolderOpen,
  FileCheck2,
  Plus,
  ClipboardList,
  Paperclip,
  ChevronLeft,
  BarChart3,
  CalendarDays,
  Trash2,
  FileDown,
  Search,
  X,
  BookOpen,
  FileText,
} from "lucide-react";
import { useApp } from "./AppShell";
import { api, buttonClass, inputClass, Notice, formatDate } from "./ui";
import {
  academicYear,
  portfolio,
  readiness,
  parents,
  type Workspace as Model,
  type Item,
  type Kind,
} from "@/lib/workspace";
import dynamic from "next/dynamic";
const Compare = dynamic(() => import("./Compare"));
const card =
  "rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900";
const muted = "text-xs leading-6 text-slate-500 dark:text-slate-400";
const small =
  "inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold hover:border-blue-400 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900";
const tone =
  "rounded-lg bg-blue-500/10 px-3 py-1 text-xs font-bold text-blue-700 dark:text-blue-300";
const labels: Record<Kind, [string, string]> = {
  folder: ["مجلد", "Folder"],
  standard: ["معيار", "Standard"],
  requirement: ["دليل مطلوب", "Requirement"],
  course: ["مساق", "Course"],
  outcome: ["مخرج تعلم", "Outcome"],
  committee: ["لجنة", "Committee"],
  decision: ["قرار", "Decision"],
  task: ["مهمة", "Task"],
  event: ["موعد", "Event"],
};
const areas: Record<string, [string, string, Kind[]]> = {
  overview: ["نظرة عامة", "Overview", []],
  quality: ["ضمان الجودة", "Quality", ["standard", "requirement", "outcome"]],
  courses: [
    "ملفات المساقات",
    "Course portfolios",
    ["course", "requirement", "outcome"],
  ],
  committees: [
    "اللجان والقرارات",
    "Committees & decisions",
    ["committee", "decision"],
  ],
  tasks: ["المهام والتقويم", "Tasks & calendar", ["task", "event", "decision"]],
  reports: ["التقارير والمقارنة", "Reports & comparison", []],
  activity: ["مركز الإشعارات", "Activity center", []],
  folders: ["المجلدات المشتركة", "Shared folders", ["folder"]],
  guide: ["دليل الاستخدام", "User guide", []],
};
const templates = {
  course: [
    "خطة المساق",
    "نواتج التعلم وأدوات التقييم",
    "نموذج الامتحان",
    "عينات أعمال الطلبة",
    "تقرير قياس المخرجات",
    "خطة التحسين",
  ],
  standard: [
    "وصف المعيار",
    "الأدلة الداعمة",
    "نتائج القياس",
    "إجراءات التحسين",
  ],
};
const today = () =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Amman" }).format(
    new Date(),
  );
const rootArea = (x: Kind) =>
  x === "course"
    ? "courses"
    : x === "folder"
      ? "folders"
      : x === "committee" || x === "decision"
        ? "committees"
        : ["task", "event"].includes(x)
          ? "tasks"
          : "quality";
const actionable = (x: Item) => ["task", "decision", "event"].includes(x.kind);
const percent = (v: number | null) => (v === null ? "—" : v + "%");
export default function Workspace({ area }: { area: string }) {
  const { t, lang, me, isAdmin } = useApp();
  const params = useSearchParams();
  const [model, setModel] = useState<Model>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [program, setProgram] = useState(params.get("program") || "");
  const [year, setYear] = useState("");
  const [term, setTerm] = useState("");
  const [focus, setFocus] = useState(params.get("item") || "");
  const [search, setSearch] = useState("");
  const [mine, setMine] = useState(false);
  const [form, setForm] = useState<{
    kind: Kind;
    item?: Item;
    parent?: Item;
    title?: string;
  }>();
  const [month, setMonth] = useState(today().slice(0, 7));
  const [missing, setMissing] = useState(false);
  const [link, setLink] = useState("");
  const [suggest, setSuggest] = useState<string[]>([]);
  const [source, setSource] = useState("");
  const [period, setPeriod] = useState("");
  const [ar, en, types] = areas[area];
  const kindLabel = (k: Kind) => t(...labels[k]);
  const refresh = () => api<Model>("/api/workspace").then(setModel);
  useEffect(() => {
    if (area !== "guide") refresh().catch((e) => setError(e.message));
  }, [area]);
  async function perform(fn: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  async function change(payload: unknown) {
    await perform(async () => {
      const result = await api<{ id?: string }>("/api/workspace", {
        method: "POST",
        json: payload,
      });
      setForm(undefined);
      setLink("");
      await refresh();
      if (result.id) {
        setFocus(result.id);
        setSearch("");
        setMine(false);
        setMissing(false);
        setYear("");
        setTerm("");
      }
    });
  }
  if (area === "guide") return <Guide />;
  if (!model)
    return error ? (
      <Notice>{error}</Notice>
    ) : (
      <div className="h-64 animate-pulse rounded-2xl bg-blue-500/10" />
    );
  const { programs, people, items, files, activity } = model;
  const programName = (id: string) =>
    programs.find((p) => p.id === id)?.name ?? "";
  const person = (id: string | null) =>
    people.find((p) => p.id === id)?.name ??
    (id === me?.user.id ? me?.user.name : "") ??
    "";
  const manages = (id: string) => programs.some((p) => p.id === id && p.manage);
  const manager = isAdmin || programs.some((p) => p.manage);
  const who = me?.user.id;
  const canEdit = (x: Item) => manages(x.program) || x.creator === who;
  const canWork = (x: Item) => canEdit(x) || x.assignee === who;
  const belongs = (x: Item) => x.assignee === who || x.creator === who;
  const matches = (x: Item) =>
    (!program || x.program === program) &&
    (!term || term === x.term) &&
    (!year || year === x.year) &&
    (!mine || belongs(x));
  const scoped = items.filter(matches);
  const docList = files.filter((f) => !program || f.program === program);
  const docIds = new Set(docList.map((f) => f.id));
  const chosen = scoped.find((x) => x.id === focus);
  const group = chosen ? portfolio(scoped, chosen.id) : scoped;
  const current = readiness(group);
  const open = scoped
    .filter((x) => actionable(x) && x.state !== "done")
    .sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999"));
  const late = open.filter((x) => x.due && x.due < today());
  const formProgram =
    form?.item?.program ||
    form?.parent?.program ||
    program ||
    programs[0]?.id ||
    "";
  const stateName = (x: Item) =>
    x.kind === "requirement"
      ? x.links.length
        ? t("مكتمل", "Complete")
        : t("ناقص", "Missing")
      : x.kind === "outcome" && x.actual !== null && x.target !== null
        ? x.actual >= x.target
          ? t("متحقق", "Met")
          : t("دون الهدف", "Below target")
        : actionable(x)
          ? x.state === "done"
            ? t("مكتمل", "Done")
            : x.state === "active"
              ? t("قيد التنفيذ", "In progress")
              : t("مفتوح", "Open")
          : kindLabel(x.kind);
  const termName = (v: string) =>
    v === "1"
      ? t("الأول", "First")
      : v === "2"
        ? t("الثاني", "Second")
        : t("الصيفي", "Summer");
  const clear = () => {
    setFocus("");
    setSearch("");
    setMissing(false);
    setForm(undefined);
    setSuggest([]);
    setSource("");
    setLink("");
  };
  const itemHref = (x: Item) => "/" + rootArea(x.kind) + "?item=" + x.id;
  const list = (rows: Item[]) =>
    rows.length ? (
      <ul className="divide-y divide-slate-100 dark:divide-slate-800">
        {rows.map((x) => (
          <li key={x.id}>
            <Link
              href={itemHref(x)}
              className="flex items-center justify-between gap-3 py-3 text-sm hover:text-blue-600"
            >
              <span className="min-w-0">
                <bdi className="block truncate font-bold">{x.title}</bdi>
                <span className={muted}>
                  {programName(x.program)} ·{" "}
                  {person(x.assignee) || kindLabel(x.kind)}
                </span>
              </span>
              <span
                className={
                  x.due && x.due < today() && x.state !== "done"
                    ? "text-xs font-bold text-rose-600"
                    : muted
                }
              >
                {x.due || stateName(x)}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    ) : (
      <p className={muted}>
        {t("لا توجد عناصر في هذا النطاق.", "No items in this selection.")}
      </p>
    );
  const save = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!form) return;
    const values = new FormData(e.currentTarget);
    const val = (k: string) => String(values.get(k) || "").trim();
    const data = {
      title: val("title"),
      description: val("description"),
      due: val("due") || null,
      assignee: val("assignee") || null,
      target: val("target") ? Number(val("target")) : null,
      actual: val("actual") ? Number(val("actual")) : null,
    };
    const p = form.parent;
    return change(
      form.item
        ? { action: "edit", id: form.item.id, seq: form.item.seq, ...data }
        : {
            action: "create",
            kind: form.kind,
            parent: p?.id || null,
            program: p?.program || val("program"),
            year: p?.year || val("year"),
            term: p?.term || val("term"),
            checklist: val("checklist")
              .split("\n")
              .map((x) => x.trim())
              .filter(Boolean),
            ...data,
          },
    );
  };
  const years = [...new Set([academicYear(), ...items.map((x) => x.year)])]
    .sort()
    .reverse();
  const control = (
    <div className="flex flex-wrap items-center gap-2 print:hidden">
      <select
        aria-label={t("البرنامج", "Program")}
        className={small + " max-w-60"}
        value={program}
        onChange={(e) => {
          clear();
          setProgram(e.target.value);
        }}
      >
        <option value="">{t("كل البرامج", "All programs")}</option>
        {programs.map((p) => (
          <option key={p.id} value={p.id}>
            {p.department} · {p.name}
          </option>
        ))}
      </select>
      <select
        aria-label={t("السنة", "Year")}
        className={small}
        value={year}
        onChange={(e) => {
          clear();
          setYear(e.target.value);
        }}
      >
        <option value="">{t("كل السنوات", "All years")}</option>
        {years.map((y) => (
          <option key={y}>{y}</option>
        ))}
      </select>
      <select
        aria-label={t("الفصل", "Term")}
        className={small}
        value={term}
        onChange={(e) => {
          clear();
          setTerm(e.target.value);
        }}
      >
        <option value="">{t("كل الفصول", "All terms")}</option>
        {["1", "2", "3"].map((v) => (
          <option key={v} value={v}>
            {termName(v)}
          </option>
        ))}
      </select>
      <button
        aria-pressed={mine}
        className={mine ? tone : small}
        onClick={() => {
          clear();
          setMine(!mine);
        }}
      >
        {t("المسند إليّ وما أنشأته", "My work")}
      </button>
    </div>
  );
  const reportItems = group.filter((x) => !period || x.due?.startsWith(period));
  const reportRows = [
    [
      t("البرنامج", "Program"),
      t("السنة", "Year"),
      t("الفصل", "Term"),
      t("النوع", "Type"),
      t("العنوان", "Title"),
      t("المسؤول", "Owner"),
      t("الموعد", "Deadline"),
      t("الحالة", "Status"),
      t("الأدلة", "Evidence"),
      t("النتيجة / الهدف", "Actual / Target"),
    ],
    ...reportItems.map((x) => [
      programName(x.program),
      x.year,
      termName(x.term),
      kindLabel(x.kind),
      x.title,
      person(x.assignee),
      x.due ?? "",
      stateName(x),
      x.links
        .map((id) => {
          const f = files.find((d) => d.id === id);
          return f
            ? f.name +
                " v" +
                f.revision +
                " " +
                location.origin +
                "/document?docId=" +
                id
            : "";
        })
        .join("\n"),
      x.kind === "outcome" ? percent(x.actual) + " / " + percent(x.target) : "",
    ]),
  ];
  const related = Array.from(
    new Set(reportItems.flatMap((x) => x.links)),
  ).flatMap((id) => files.find((f) => f.id === id) ?? []);
  const exports = (
    <div className="flex flex-wrap gap-2">
      {(["excel", "word", "pdf", "zip"] as const).map((k) => (
        <button
          key={k}
          className={small}
          disabled={
            busy || !reportItems.length || (k === "zip" && !related.length)
          }
          onClick={() =>
            perform(async () => {
              const tools = await import("@/lib/reports");
              return k === "zip"
                ? tools.evidencePack(related, reportRows)
                : tools.exportRows(
                    k,
                    "KASIT - " + t(ar, en),
                    reportRows,
                    lang === "ar",
                  );
            })
          }
        >
          <FileDown size={15} />
          {k === "zip"
            ? t("حزمة الأدلة", "Evidence ZIP")
            : k === "pdf"
              ? t("طباعة / PDF", "Print / PDF")
              : k.toUpperCase()}
        </button>
      ))}
    </div>
  );
  const title = t(ar, en);
  const selectedProg = programs.find((p) => p.id === program);
  const total = readiness(scoped);
  const measures = [
    {
      label: t("الملفات المعتمدة", "Published files"),
      value: docIds.size,
      icon: FolderOpen,
      color: "text-blue-600 bg-blue-500/10",
      url: "/dashboard",
    },
    {
      label: t("اكتمال الأدلة", "Evidence coverage"),
      value: percent(total.percent),
      icon: FileCheck2,
      color: "text-teal-600 bg-teal-500/10",
      url: "/quality",
    },
    {
      label: t("الأدلة الناقصة", "Missing evidence"),
      value: total.missing.length,
      icon: ClipboardList,
      color: "text-amber-600 bg-amber-500/10",
      url: "/reports",
    },
    {
      label: t("مهام وقرارات متأخرة", "Overdue items"),
      value: late.length,
      icon: Clock3,
      color: "text-rose-600 bg-rose-500/10",
      url: "/tasks",
    },
  ];
  const createKinds = (
    chosen
      ? (Object.keys(parents).filter((k) =>
          parents[k as Kind].includes(chosen.kind),
        ) as Kind[])
      : types.filter((k) => !["requirement", "outcome"].includes(k))
  ).filter(
    (k) =>
      !["standard", "committee"].includes(k) ||
      (selectedProg?.manage ?? manager),
  );
  const shown = chosen
    ? scoped.filter((x) => x.parent === chosen.id)
    : scoped.filter(
        (x) =>
          types.includes(x.kind) &&
          (area === "tasks" || !x.parent || !!search || mine),
      );
  const contains = (x: Item) =>
    [x.title, x.description, person(x.assignee)]
      .join(" ")
      .toLowerCase()
      .includes(search.toLowerCase());
  const fileChoices = chosen
    ? files.filter(
        (f) => f.program === chosen.program && !chosen.links.includes(f.id),
      )
    : [];
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className={muted}>
            {isAdmin
              ? t("جميع البرامج · مدير النظام", "Institution · Admin")
              : manager
                ? t("متابعة القسم", "Department oversight")
                : t("مساحة عضو هيئة التدريس", "Faculty workspace")}
          </p>
          <h2 className="text-2xl font-black">
            {area === "overview"
              ? t("أهلًا، ", "Welcome, ") + (me?.user.name.split("@")[0] ?? "")
              : title}
          </h2>
        </div>
        <div className="flex flex-wrap gap-2">
          {area === "overview" && (
            <Link href="/upload" className={buttonClass}>
              <Plus className="inline" size={16} /> {t("رفع مستند", "Upload")}
            </Link>
          )}
          {createKinds.map((k) => (
            <button
              key={k}
              disabled={!programs.length}
              className={small}
              onClick={() => {
                setForm({ kind: k, parent: chosen });
                setError("");
              }}
            >
              <Plus size={15} />
              {kindLabel(k)}
            </button>
          ))}
        </div>
      </div>
      {area !== "activity" && control}
      {busy && (
        <div role="status" className={tone}>
          {t("جارٍ التنفيذ…", "Working…")}
        </div>
      )}
      {error && <Notice>{error}</Notice>}
      {!programs.length && (
        <Notice>
          {t("لا يوجد برنامج مسند إلى حسابك.", "No program assigned.")}
        </Notice>
      )}
      {form && (
        <Editor
          key={form.kind + (form.item?.id ?? "") + (form.title ?? "")}
          {...{ model, form, save, formProgram, busy, term, year }}
          close={() => setForm(undefined)}
        />
      )}

      {["overview", "reports"].includes(area) && (
        <>
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            {measures.map((m) => (
              <Link
                key={m.url}
                href={m.url}
                className={card + " hover:border-blue-400"}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className={muted}>{m.label}</span>
                  <span className={"rounded-xl p-2 " + m.color}>
                    <m.icon size={19} />
                  </span>
                </div>
                <p className="mt-2 text-3xl font-black tabular-nums">
                  {m.value}
                </p>
              </Link>
            ))}
          </div>
          <div className="grid gap-4 xl:grid-cols-[1.55fr_1fr]">
            <section className={card}>
              <h3 className="flex items-center gap-2 font-extrabold">
                <BarChart3 size={18} className="text-blue-500" />
                {t("جاهزية البرامج", "Program readiness")}
              </h3>
              <p className={muted}>
                {t(
                  "النسبة = المتطلبات المرتبطة بإصدار معتمد حالي ÷ جميع المتطلبات المسجلة. لا تمثّل قرار اعتماد رسمي. عدد الملفات يشمل كامل البرنامج.",
                  "Coverage counts requirements with current approved evidence. This is not an accreditation decision. File count covers the full program.",
                )}
              </p>
              <div className="mt-5 max-h-80 space-y-5 overflow-auto">
                {programs
                  .filter((p) => !program || p.id === program)
                  .map((p) => {
                    const r = readiness(
                      scoped.filter((x) => x.program === p.id),
                    );
                    return (
                      <Link
                        key={p.id}
                        href={"/quality?program=" + p.id}
                        className="block"
                      >
                        <div className="mb-2 flex items-center justify-between gap-3 text-xs font-bold">
                          <span className="min-w-0 truncate">
                            <span className="me-2 rounded-md bg-blue-500/10 px-2 py-1 text-blue-600">
                              {p.department}
                            </span>
                            <bdi>{p.name}</bdi>
                          </span>
                          <span className="shrink-0" dir="ltr">
                            {r.total
                              ? r.done +
                                " / " +
                                r.total +
                                " · " +
                                percent(r.percent)
                              : t("لا متطلبات", "No requirements")}
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800">
                          <div
                            style={{ width: (r.percent ?? 0) + "%" }}
                            className="h-full rounded-full bg-linear-to-r from-blue-600 to-cyan-400"
                          />
                        </div>
                      </Link>
                    );
                  })}
              </div>
            </section>
            <section className={card}>
              <div className="flex items-center justify-between">
                <h3 className="font-extrabold">
                  {t("الأدلة الناقصة", "Missing evidence")}
                </h3>
                <span className={tone}>{total.missing.length}</span>
              </div>
              <div className="max-h-80 overflow-auto">
                {list(total.missing)}
              </div>
            </section>
          </div>
          {area === "overview" ? (
            <div className="grid gap-4 md:grid-cols-2">
              <section className={card}>
                <h3 className="mb-3 font-extrabold">
                  {t("المتابعة القادمة", "Next up")}
                </h3>
                {list(open.slice(0, 6))}
              </section>
              <section className={card}>
                <h3 className="mb-3 font-extrabold">
                  {t("آخر الملفات المعتمدة", "Recent published files")}
                </h3>
                {[...docIds].slice(0, 6).map((id) => {
                  const f = docList.find((f) => f.id === id)!;
                  return (
                    <Link
                      key={id}
                      href={"/document?docId=" + id}
                      className="flex items-center gap-3 border-b border-slate-100 py-3 text-sm dark:border-slate-800"
                    >
                      <FileText size={17} className="shrink-0 text-blue-500" />
                      <bdi className="flex-1 truncate">{f.name}</bdi>
                      <span className={tone}>v{f.revision}</span>
                    </Link>
                  );
                })}
              </section>
            </div>
          ) : (
            <>
              <section className={card + " space-y-4"}>
                <h3 className="font-bold">
                  {t(
                    "تقرير المتطلبات والمهام",
                    "Requirements and tasks report",
                  )}
                </h3>
                <label className={muted}>
                  {t("شهر الاستحقاق (اختياري)", "Due month (optional)")}{" "}
                  <input
                    className={small}
                    type="month"
                    value={period}
                    onChange={(e) => setPeriod(e.target.value)}
                  />
                </label>
                <p className={muted}>
                  {reportItems.length}{" "}
                  {t("سجلًا ضمن التقرير", "records in report")} ·{" "}
                  {related.length} {t("ملفًا مرتبطًا", "linked files")}
                </p>
                {exports}
                <div className="grid gap-3 sm:grid-cols-2">
                  {years.map((y) => {
                    const r = readiness(
                      items.filter(
                        (x) =>
                          x.year === y &&
                          (!program || x.program === program) &&
                          (!term || term === x.term) &&
                          (!mine || belongs(x)),
                      ),
                    );
                    return (
                      <p key={y} className={tone}>
                        {y} · {percent(r.percent)} ({r.done}/{r.total})
                      </p>
                    );
                  })}
                </div>
              </section>
              <Compare files={docList} />
            </>
          )}
        </>
      )}
      {area === "activity" && (
        <div className="grid gap-4 xl:grid-cols-2">
          <section className={card}>
            <h3 className="font-bold">{t("بحاجة لمتابعتي", "My reminders")}</h3>
            {list(
              [...open, ...total.missing].filter(
                (x) => belongs(x) || manages(x.program),
              ),
            )}
          </section>
          <section className={card}>
            <h3 className="mb-2 font-bold">
              {t("آخر العمليات", "Recent activity")}
            </h3>
            {!activity.length && (
              <p className={muted}>
                {t("لا توجد عمليات بعد.", "No recent events.")}
              </p>
            )}
            {activity.map((x, i) => (
              <div
                key={i}
                className="border-b border-slate-100 py-3 text-sm dark:border-slate-800"
              >
                <b className={tone}>
                  {lang === "ar"
                    ? (
                        {
                          create: "إنشاء",
                          retire: "إزالة",
                          update: "تحديث",
                          upload: "رفع",
                          approve: "اعتماد",
                          link: "ربط",
                          unlink: "فصل",
                        } as Record<string, string>
                      )[x.action]
                    : x.action}
                </b>{" "}
                <bdi>{x.title}</bdi>
                <div className={muted}>
                  {x.actor} · {formatDate(x.at, lang)} ·{" "}
                  {programName(x.program)}
                </div>
              </div>
            ))}
          </section>
        </div>
      )}
      {area === "tasks" && (
        <section className={card}>
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <CalendarDays size={20} />
            <input
              aria-label={t("الشهر", "Month")}
              type="month"
              className={small}
              value={month}
              onChange={(e) => setMonth(e.target.value || today().slice(0, 7))}
            />
            <span className={tone}>
              {late.length} {t("متأخر", "overdue")}
            </span>
          </div>
          <div className="grid grid-cols-7 gap-1">
            {Array.from({ length: 7 }, (_, i) => (
              <b key={i} className="text-center text-xs">
                {new Intl.DateTimeFormat(lang, { weekday: "short" }).format(
                  new Date(2023, 0, 1 + i),
                )}
              </b>
            ))}
            {Array.from(
              { length: new Date(month + "-01T12:00").getDay() },
              (_, i) => (
                <span key={"empty" + i} />
              ),
            )}
            {Array.from(
              {
                length: new Date(
                  +month.slice(0, 4),
                  +month.slice(5),
                  0,
                ).getDate(),
              },
              (_, i) => {
                const day = month + "-" + String(i + 1).padStart(2, "0");
                const tasks = scoped.filter((x) => x.due === day);
                return (
                  <div
                    key={day}
                    className={
                      "min-h-12 rounded-lg p-1 text-xs sm:min-h-16 sm:p-2 " +
                      (day === today()
                        ? "bg-blue-500/15 font-extrabold"
                        : "bg-slate-500/5")
                    }
                  >
                    {i + 1}
                    {tasks.map((x) => (
                      <Link
                        key={x.id}
                        className="mt-1 block truncate rounded bg-indigo-500/15 px-1 text-indigo-700 dark:text-indigo-300"
                        title={x.title}
                        href={itemHref(x)}
                      >
                        {x.title}
                      </Link>
                    ))}
                  </div>
                );
              },
            )}
          </div>
        </section>
      )}
      {types.length > 0 && (
        <>
          {chosen && (
            <section className={card + " space-y-4"}>
              <div className="flex flex-wrap items-center gap-2">
                <button className={small} onClick={clear}>
                  {title}
                  <ChevronLeft size={14} />
                </button>
                {chosen.parent && (
                  <button
                    className={small}
                    onClick={() => {
                      clear();
                      setFocus(chosen.parent!);
                    }}
                  >
                    {items.find((x) => x.id === chosen.parent)?.title}
                  </button>
                )}
                <span className={tone}>{kindLabel(chosen.kind)}</span>
                {canEdit(chosen) && (
                  <>
                    <button
                      className={small}
                      onClick={() =>
                        setForm({ kind: chosen.kind, item: chosen })
                      }
                    >
                      {t("تعديل", "Edit")}
                    </button>
                    <button
                      className={small}
                      onClick={() => {
                        if (
                          confirm(
                            t(
                              "إزالة هذا البند من المتابعة؟ لا يتم حذف المستندات.",
                              "Remove this item from tracking? Files are retained.",
                            ),
                          )
                        )
                          change({
                            action: "retire",
                            id: chosen.id,
                            seq: chosen.seq,
                          });
                      }}
                    >
                      <Trash2 size={15} />
                      {t("إزالة", "Remove")}
                    </button>
                  </>
                )}
              </div>
              <h2 className="break-words text-xl font-extrabold">
                {chosen.title}
              </h2>
              <p className={muted}>
                {programName(chosen.program)} · {chosen.year} ·{" "}
                {termName(chosen.term)} · {person(chosen.assignee)} ·{" "}
                {chosen.due}
              </p>
              <p className="whitespace-pre-wrap break-words text-sm">
                {chosen.description}
              </p>
              {chosen.kind === "outcome" && (
                <p>
                  {t("النتيجة / الهدف", "Actual / target")}{" "}
                  {percent(chosen.actual)} / {percent(chosen.target)} ·{" "}
                  {stateName(chosen)}
                </p>
              )}
              {actionable(chosen) && (
                <select
                  aria-label={t("الحالة", "Status")}
                  disabled={!canWork(chosen) || busy}
                  className={small}
                  value={chosen.state}
                  onChange={(e) =>
                    change({
                      action: "state",
                      state: e.target.value,
                      id: chosen.id,
                      seq: chosen.seq,
                    })
                  }
                >
                  <option value="open">{t("مفتوح", "Open")}</option>
                  <option value="active">
                    {t("قيد التنفيذ", "In progress")}
                  </option>
                  <option value="done">{t("مكتمل", "Done")}</option>
                </select>
              )}
              {current.total > 0 && (
                <div className="flex flex-wrap gap-2">
                  <span className={tone}>
                    {t("اكتمال الأدلة", "Coverage")} {percent(current.percent)}{" "}
                    · {current.done}/{current.total}
                  </span>
                  <button
                    className={small}
                    onClick={() => setMissing(!missing)}
                  >
                    {missing
                      ? t("عرض الكل", "Show all")
                      : t("النواقص فقط", "Missing only")}
                  </button>
                </div>
              )}
              <div className="space-y-2 border-t border-slate-200 pt-4 dark:border-slate-700">
                <h3 className="font-bold">
                  {t("الملفات المرتبطة", "Published attachments")}
                </h3>
                {chosen.links.map((id) => (
                  <div key={id} className="flex items-center gap-2">
                    <Link
                      className="truncate text-sm font-bold text-blue-600"
                      href={"/document?docId=" + id}
                    >
                      {files.find((f) => f.id === id)?.name}
                    </Link>
                    {canWork(chosen) && (
                      <button
                        className={small}
                        onClick={() =>
                          change({
                            action: "unlink",
                            id: chosen.id,
                            documentId: id,
                          })
                        }
                      >
                        {t("فصل", "Unlink")}
                      </button>
                    )}
                  </div>
                ))}
                {canWork(chosen) && (
                  <div className="flex flex-wrap gap-2">
                    <select
                      className={small + " min-w-0 max-w-full flex-1"}
                      value={link}
                      onChange={(e) => setLink(e.target.value)}
                    >
                      <option value="">
                        {t(
                          "اختر إصدارًا معتمدًا من البرنامج",
                          "Select a published version",
                        )}
                      </option>
                      {fileChoices.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name} · v{f.revision}
                        </option>
                      ))}
                    </select>
                    <button
                      className={small}
                      disabled={!link || busy}
                      onClick={() =>
                        change({
                          action: "link",
                          id: chosen.id,
                          documentId: link,
                        })
                      }
                    >
                      <Paperclip size={15} />
                      {t("ربط", "Link")}
                    </button>
                    <Link
                      className={small}
                      href={"/upload?folder=" + chosen.program}
                    >
                      {t("رفع مستند", "Upload")}
                    </Link>
                  </div>
                )}
              </div>
              {chosen.kind === "committee" && canWork(chosen) && (
                <div className="space-y-2">
                  <h3 className="font-bold">
                    {t(
                      "اقتراح القرارات من محضر معتمد",
                      "Suggest decisions from published minutes",
                    )}
                  </h3>
                  <select
                    className={inputClass}
                    value={source}
                    onChange={(e) => {
                      setSource(e.target.value);
                      setSuggest([]);
                    }}
                  >
                    <option value="">
                      {t("اختر محضرًا مرتبطًا", "Select linked minutes")}
                    </option>
                    {chosen.links.map((id) => (
                      <option key={id} value={id}>
                        {files.find((f) => f.id === id)?.name}
                      </option>
                    ))}
                  </select>
                  <button
                    disabled={busy || !source}
                    className={small}
                    onClick={() =>
                      perform(async () => {
                        const { lines } = await api<{ lines: string[] }>(
                          "/api/insights?minutes=" + source,
                        );
                        if (!lines.length)
                          throw Error(
                            t(
                              "لم تُكتشف قرارات صريحة. أضف القرار يدويًا.",
                              "No explicit decisions found. Add one manually.",
                            ),
                          );
                        setSuggest(lines);
                      })
                    }
                  >
                    {t("استخراج المقترحات", "Extract suggestions")}
                  </button>
                  {suggest.map((v, i) => (
                    <button
                      key={i}
                      className={small + " w-full text-start"}
                      onClick={() =>
                        setForm({
                          kind: "decision",
                          parent: chosen,
                          title: v.slice(0, 300),
                        })
                      }
                    >
                      {v}
                      <Plus size={16} />
                    </button>
                  ))}
                </div>
              )}
              {exports}
            </section>
          )}
          <div className="flex items-center gap-2">
            <Search size={18} />
            <input
              type="search"
              className={inputClass + " max-w-md"}
              placeholder={t(
                "ابحث بالعنوان أو المسؤول",
                "Search by title or owner",
              )}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {(missing ? current.missing : shown).filter(contains).map((x) => {
              const r = readiness(portfolio(scoped, x.id));
              return (
                <button
                  key={x.id}
                  className={
                    card +
                    " space-y-3 text-start transition hover:border-blue-400 hover:shadow-md"
                  }
                  onClick={() => {
                    clear();
                    setFocus(x.id);
                    window.document.querySelector("main")?.scrollTo(0, 0);
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className={tone}>{stateName(x)}</span>
                    <ArrowUpRight size={17} className="text-slate-400" />
                  </div>
                  <h3 className="line-clamp-2 break-words font-bold">
                    {x.title}
                  </h3>
                  <p className={muted}>
                    {programName(x.program)} · {x.year} · {termName(x.term)}
                  </p>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span>{person(x.assignee) || x.due}</span>
                    <span>
                      {r.total
                        ? percent(r.percent)
                        : x.links.length + " " + t("ملفات", "files")}
                    </span>
                  </div>
                  {r.total > 0 && (
                    <div className="h-1.5 rounded-full bg-slate-500/10">
                      <div
                        className="h-full rounded-full bg-teal-500"
                        style={{ width: percent(r.percent) }}
                      />
                    </div>
                  )}
                </button>
              );
            })}
          </div>
          {!(missing ? current.missing : shown).some(contains) &&
            !form &&
            !chosen && (
              <section className={card + " py-14 text-center"}>
                <BookOpen className="mx-auto mb-3 text-blue-500" />
                <p className="font-bold">
                  {t("لا توجد سجلات هنا بعد", "No matching records")}
                </p>
                <p className={muted}>
                  {createKinds.length
                    ? t(
                        "استخدم زر الإضافة أعلاه لتسجيل أول بند.",
                        "Use the add button above to create the first entry.",
                      )
                    : t(
                        "يضيف رئيس القسم أو المدير المعايير واللجان.",
                        "A manager sets up standards and committees.",
                      )}
                </p>
              </section>
            )}
        </>
      )}
    </div>
  );
}

function Editor({
  model,
  form,
  save,
  formProgram,
  busy,
  term,
  year,
  close,
}: {
  model: Model;
  form: { item?: Item; parent?: Item; kind: Kind; title?: string };
  save: (e: FormEvent<HTMLFormElement>) => void;
  formProgram: string;
  busy: boolean;
  term: string;
  year: string;
  close: () => void;
}) {
  const { t, me } = useApp();
  const { item, parent, kind } = form;
  const programs = model.programs.filter(
    (p) => !["standard", "committee"].includes(kind) || p.manage,
  );
  const [program, setProgram] = useState(
    programs.some((p) => p.id === formProgram)
      ? formProgram
      : (programs[0]?.id ?? ""),
  );
  const manage = programs.some((p) => p.id === program && p.manage);
  const [check, setCheck] = useState("");
  const [title, setTitle] = useState(item?.title ?? form.title ?? "");
  const [notes, setNotes] = useState(item?.description ?? "");
  const [choice, setChoice] = useState("");
  const presets =
    kind === "course"
      ? [courseFollowUp]
      : [...placement, ...supportingEvidence];
  const preset = choice === "" ? undefined : presets[Number(choice)];
  return (
    <form
      onSubmit={save}
      className={card + " grid gap-4 text-sm sm:grid-cols-2"}
    >
      <div className="col-span-full flex justify-between">
        <h3 className="font-extrabold">
          {t(...labels[kind])} · {item ? t("تعديل", "Edit") : t("إضافة", "Add")}
        </h3>
        <button type="button" aria-label={t("إغلاق", "Close")} onClick={close}>
          <X size={17} />
        </button>
      </div>
      {!item && !parent && (
        <>
          <label>
            {t("البرنامج", "Program")}
            <select
              required
              className={inputClass}
              name="program"
              value={program}
              onChange={(e) => setProgram(e.target.value)}
            >
              {programs.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <div className="flex gap-2">
            <label>
              {t("السنة الأكاديمية", "Academic year")}
              <input
                name="year"
                required
                className={inputClass}
                defaultValue={year || academicYear()}
                pattern="20[0-9]{2}-20[0-9]{2}"
              />
            </label>
            <label>
              {t("الفصل", "Term")}
              <select
                name="term"
                className={inputClass}
                defaultValue={term || "1"}
              >
                <option value="1">{t("الأول", "First")}</option>
                <option value="2">{t("الثاني", "Second")}</option>
                <option value="3">{t("الصيفي", "Summer")}</option>
              </select>
            </label>
          </div>
        </>
      )}
      {!item && (kind === "course" || kind === "standard") && (
        <section className="col-span-full grid gap-3 rounded-xl border border-blue-300 bg-blue-500/5 p-4">
          <label className="font-bold">
            {t("قوالب مستندات الكلية", "Faculty document templates")}
            <select
              className={inputClass}
              value={choice}
              onChange={(e) => setChoice(e.target.value)}
            >
              <option value="">
                {t("اختر قالبًا إن رغبت", "Choose a template (optional)")}
              </option>
              <optgroup
                label={t(
                  "تسكين بكالوريوس الأمن السيبراني",
                  "Cybersecurity BSc placement",
                )}
              >
                {presets.slice(0, placement.length).map((p, i) => (
                  <option key={i} value={i}>
                    {p.title}
                  </option>
                ))}
              </optgroup>
              {kind === "standard" && (
                <optgroup
                  label={t(
                    "تصنيفات أدلة مقترحة",
                    "Suggested evidence categories",
                  )}
                >
                  {supportingEvidence.map((p, i) => (
                    <option key={p.title} value={i + placement.length}>
                      {p.title}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </label>
          <p className={muted}>
            {t(
              "راجع انطباق البنود على البرنامج المختار. القالب لا يرفق مستندًا ولا يمنح اعتمادًا.",
              "Check applicability to this program. Templates do not attach files or certify compliance.",
            )}
          </p>
          {preset && (
            <>
              <p dir="rtl">{preset.note}</p>
              <ul dir="rtl" className="list-inside list-disc">
                {preset.items.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
              <button
                type="button"
                className={small + " justify-self-start"}
                onClick={() => {
                  if (kind === "standard" && !title.trim())
                    setTitle(preset.title);
                  setNotes((old) =>
                    old.includes(preset.note)
                      ? old
                      : [old, preset.note].filter(Boolean).join("\n"),
                  );
                  setCheck((old) =>
                    [
                      ...new Set([
                        ...old
                          .split("\n")
                          .map((x) => x.trim())
                          .filter(Boolean),
                        ...preset.items,
                      ]),
                    ].join("\n"),
                  );
                  setChoice("");
                }}
              >
                {t("إضافة البنود والمصدر", "Add items and source")}
              </button>
            </>
          )}
        </section>
      )}
      <label className="col-span-full">
        {t("العنوان", "Title")}
        <input
          className={inputClass}
          name="title"
          required
          maxLength={300}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>
      <label>
        {t("المسؤول", "Assignee")}
        <select
          key={program}
          name="assignee"
          defaultValue={item?.assignee || ""}
          className={inputClass}
        >
          <option value="">{t("غير مسند", "Unassigned")}</option>
          {model.people
            .filter(
              (p) =>
                p.program === program &&
                (manage || p.id === me?.user.id || p.id === item?.assignee),
            )
            .map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
        </select>
      </label>
      <label>
        {t("الموعد", "Due date")}
        <input
          type="date"
          className={inputClass}
          defaultValue={item?.due || ""}
          name="due"
        />
      </label>
      {kind === "outcome" && (
        <>
          <label>
            {t("النسبة المستهدفة", "Target %")}
            <input
              type="number"
              min="0"
              max="100"
              step="0.01"
              name="target"
              defaultValue={item?.target ?? ""}
              className={inputClass}
            />
          </label>
          <label>
            {t("نسبة التحقق الفعلية", "Actual %")}
            <input
              type="number"
              min="0"
              max="100"
              step="0.01"
              name="actual"
              defaultValue={item?.actual ?? ""}
              className={inputClass}
            />
          </label>
        </>
      )}
      <label className="col-span-full">
        {t("التفاصيل والملاحظات", "Details and notes")}
        <textarea
          className={inputClass}
          name="description"
          maxLength={5000}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </label>
      {!item && (kind === "course" || kind === "standard") && (
        <div className="col-span-full space-y-2">
          <label>
            {t(
              "الأدلة المطلوبة، كل متطلب في سطر",
              "Required evidence, one per line",
            )}
            <textarea
              rows={4}
              className={inputClass}
              name="checklist"
              value={check}
              onChange={(e) => setCheck(e.target.value)}
            />
          </label>
          <button
            className={small}
            type="button"
            onClick={() =>
              setCheck(
                [
                  ...new Set([
                    ...check.split("\n").filter(Boolean),
                    ...templates[kind],
                  ]),
                ].join("\n"),
              )
            }
          >
            {t("إضافة أمثلة مقترحة غير رسمية", "Append unofficial examples")}
          </button>
        </div>
      )}
      <button type="submit" disabled={busy} className={buttonClass}>
        {t("حفظ", "Save")}
      </button>
    </form>
  );
}

function Guide() {
  const { t } = useApp();
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <h2 className="text-2xl font-black">
        {t("من المستند إلى الدليل", "From upload to evidence")}
      </h2>
      {(
        [
          [
            "/upload",
            "ارفع الملف",
            "اختر البرامج بعناية. يملك مستخدموها صلاحية الاطلاع بعد الاعتماد.",
            "Upload",
            "Select destinations carefully. Members can read published files.",
          ],
          [
            "/ocr-review",
            "راجع واعتمد",
            "قارن النص بالأصل، خصوصًا الأسماء والأرقام. راجع ملفك ثم اعتمده ليصبح متاحًا لفِكر بعد الفهرسة.",
            "Review",
            "Compare names and numbers to the original. Approve your upload to index it.",
          ],
          [
            "/quality",
            "اربط الأدلة",
            "أنشئ معيارًا أو مساقًا وأدخل المتطلبات من النموذج المعتمد. افتح كل متطلب واربط إصداره الحالي. السحب أو استبدال الإصدار يستدعي تحديث الدليل.",
            "Link evidence",
            "Create a standard or course and add requirements. Link the current revision to each. Recheck links after replacement or withdrawal.",
          ],
          [
            "/committees",
            "تابع القرارات",
            "اربط محضرًا باللجنة وراجع الاقتراحات، ثم حدد المسؤول والتاريخ قبل الحفظ.",
            "Track decisions",
            "Link minutes to a committee and confirm suggestions, assignee and deadline.",
          ],
          [
            "/reports",
            "جهّز التقرير",
            "اختر البرنامج والفترة، ثم صدّر التقرير أو حزمة الأدلة. احفظ الحزمة في مكان مصرح به فقط.",
            "Report",
            "Filter by program and period. Export reports or an evidence package to authorized storage.",
          ],
          [
            "/chat",
            "تحقق من المصادر",
            "افتح مصدر الإجابة وقارن المعلومة بالأصل قبل استخدامها.",
            "Verify",
            "Open the cited revision and check it before using the answer.",
          ],
        ] as const
      ).map(([url, a, b, c, d], i) => (
        <Link href={url} key={url} className={card + " block"}>
          <h3 className="font-bold text-blue-600">
            {i + 1}. {t(a, c)}
          </h3>
          <p className="mt-2 text-sm leading-7">{t(b, d)}</p>
        </Link>
      ))}
    </div>
  );
}
