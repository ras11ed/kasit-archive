"use client";

import { CloudUpload, FileCheck2 } from "lucide-react";
import { PdfOptions, isPdf, type PdfMode } from "./PdfMode";
import { academicYear, filenameYear, suggestions } from "@/lib/upload-suggestions";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { useApp } from "@/components/AppShell";
import {
  api,
  buttonClass,
  formatBytes,
  inputClass,
  Notice,
} from "@/components/ui";

interface Program {
  id: string;
  name: string;
  department: string;
  departmentId: string;
  departmentName: string;
  canUpload: boolean;
}

export const departmentNames: Record<string, string> = {
  CS: "علم الحاسوب",
  CIS: "نظم المعلومات الحاسوبية",
  IT: "تكنولوجيا المعلومات",
  AI: "الذكاء الاصطناعي",
};

const ACCEPT =
  ".pdf,.docx,.xlsx,.csv,.png,.jpg,.jpeg,.webp,.tif,.tiff,.bmp,.gif";
const MAX_BYTES = 30 * 1024 * 1024;

export default function UploadForm({
  initialFile,
  onUploaded,
  onBusy,
  initialFolder,
}: {
  initialFolder?: string;
  initialFile?: File;
  onUploaded: (id: string, name: string, destination: string) => void;
  onBusy?: (busy: boolean) => void;
}) {
  const { t } = useApp();
  const [programs, setPrograms] = useState<Program[] | null>(null);
  const [departmentId, setDepartmentId] = useState("");
  const [programId, setProgramId] = useState("");
  const [pdfMode, setPdfMode] = useState<PdfMode>("missing_text");
  const [files, setFiles] = useState<File[]>(initialFile ? [initialFile] : []);
  const file = files[0];
  const [results, setResults] = useState<
    Record<number, { id?: string; error?: string }>
  >({});
  const [current, setCurrent] = useState(0);
  const [fields, setFields] = useState<Record<string, string>>(
    initialFile ? suggestions(initialFile.name) : {},
  );
  const yearInput = useRef<HTMLInputElement>(null);
  const [checkYear, setCheckYear] = useState(false);
  const year = academicYear(fields.year ?? "");
  const suggestedYear = files.length === 1 ? filenameYear(file.name) : "";
  const invalidYear = checkYear && year === null;
  const [duplicate, setDuplicate] = useState(false);
  function choose(list: FileList | null) {
    if (uploading || !list?.length) return;
    const selected = Array.from(list ?? []);
    if (selected.length > 20 || (initialFile && selected.length > 1)) {
      setError(t("تجاوزت عدد الملفات المسموح.", "Too many files."));
      return;
    }
    setCurrent(0);
    setCheckYear(false);
    setFiles(selected);
    setPdfMode("missing_text");
    setError("");
    setDuplicate(false);
    setResults({});
    setFields(selected.length === 1 ? suggestions(selected[0].name) : {});
  }
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api<{ programs: Program[] }>("/api/programs")
      .then(({ programs }) => {
        setPrograms(programs);
        const available=programs.filter(p=>p.canUpload);
        if(!initialFolder&&available.length){
          if(available.every(p=>p.departmentId===available[0].departmentId))setDepartmentId(available[0].departmentId);
          if(available.length===1)setProgramId(available[0].id);
          return;
        }
        const target = programs.find(
          (p) =>
            p.canUpload &&
            (p.id === initialFolder || p.departmentId === initialFolder),
        );
        if (!target) return;
        setDepartmentId(target.departmentId);
        if (target.id === initialFolder) setProgramId(target.id);
        else if (available.filter(p=>p.departmentId===target.departmentId).length===1) setProgramId(target.id);
        else if (
          programs.every((p) => p.departmentId !== initialFolder || p.canUpload)
        )
          setProgramId("all");
      })
      .catch((e) => setError(e.message));
  }, [initialFolder]);

  const available=programs?.filter(p=>p.canUpload)??[];
  const departments = [
    ...new Map(available.map((p) => [p.departmentId, p])).values(),
  ];
  const mine=departmentId==="mine";
  const allDepartments = departmentId === "all"||mine;
  const allLabel = mine?t("كل تخصصاتي","All my programs"):t("جميع الأقسام", "All departments");
  const canUploadToAll =
    !!programs?.length && programs.every((p) => p.canUpload);
  const choices =
    programs?.filter(
      (p) => mine?p.canUpload:allDepartments || p.departmentId === departmentId,
    ) ?? [];
  const whole = allDepartments || programId === "all";
  const allowed = whole
    ? choices.length > 0 && choices.every((p) => p.canUpload)
    : choices.some((p) => p.id === programId && p.canUpload);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (uploading || !file || !allowed) return;
    if (year === null) {
      setCheckYear(true);
      yearInput.current?.focus();
      return;
    }
    onBusy?.(true);
    setUploading(true);
    setError("");

    for (const [index, file] of files.entries()) {
      if (results[index]?.id) continue;
      setCurrent(index + 1);
      try {
        if (
          !file.size ||
          file.size > MAX_BYTES ||
          !ACCEPT.split(",").some((ext) =>
            file.name.toLowerCase().endsWith(ext),
          )
        )
          throw Error(
            t("حجم أو صيغة غير مدعومة", "Invalid file size or format"),
          );
        const form = new FormData();
        for (const [key, value] of Object.entries(fields))
          form.append(key, key === "year" ? year : value);
        if (isPdf(file)) form.append("pdfMode", pdfMode);
        if (duplicate) form.append("allowDuplicate", "yes");
        form.append("file", file);
        if (whole) {
          form.append("departmentId", departmentId);
          for(const p of choices)form.append("expectedProgramId",p.id);
        }
        else form.append("programId", programId);

        const { document } = await api<{ document: { id: string } }>(
          "/api/documents/upload",
          { method: "POST", body: form },
        );
        const destination = allDepartments
          ? allLabel
          : whole
            ? choices[0].department +
              " · " +
              t("القسم كاملًا", "Entire department")
            : choices.find((p) => p.id === programId)!.name;
        if (files.length > 1)
          setResults((prev) => ({ ...prev, [index]: { id: document.id } }));
        else return onUploaded(document.id, file.name, destination);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (files.length === 1) setError(message);
        else setResults((prev) => ({ ...prev, [index]: { error: message } }));
      }
    }
    onBusy?.(false);
    setUploading(false);
  };

  return (
    <form
      onDragOver={(e) => {
        e.preventDefault();
        if (!uploading && e.dataTransfer.types.includes("Files")) setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        choose(e.dataTransfer.files);
      }}
      onSubmit={submit}
      className="relative space-y-4"
    >
      {dragging && (
        <div className="pointer-events-none absolute inset-0 z-10 grid place-content-center justify-items-center gap-3 rounded-2xl border-2 border-dashed border-blue-500 bg-blue-50/95 p-4 text-center font-extrabold text-blue-800 dark:bg-slate-900/95 dark:text-blue-200">
          <CloudUpload size={36} />
          {t("أفلت هنا لاختيار الملفات", "Drop here to select files")}
        </div>
      )}
      {error && <Notice>{error}</Notice>}

      <label className="block">
        <span className="mb-1 block text-xs font-bold text-slate-500">
          {t("القسم الأكاديمي", "Department")}
        </span>
        <select
          className={inputClass}
          required
          disabled={!departments.length || uploading}
          value={departmentId}
          onChange={(e) => {
            setDepartmentId(e.target.value);
            const granted=available.filter(p=>p.departmentId===e.target.value);
            setProgramId(granted.length===1?granted[0].id:"");
            setError("");
          }}
        >
          <option value="">
            {programs === null
              ? t("جاري التحميل…", "Loading…")
              : t("اختر القسم", "Select a department")}
          </option>
          {canUploadToAll&&<option value="all">{t("جميع الأقسام","All departments")}</option>}
          {!canUploadToAll&&available.length>1&&<option value="mine">{t("كل تخصصاتي","All my programs")} ({available.length})</option>}
          {departments.map((d) => (
            <option key={d.departmentId} value={d.departmentId}>
              {t(
                departmentNames[d.department] ?? d.departmentName,
                d.departmentName,
              )}{" "}
              ({d.department})
            </option>
          ))}
        </select>
      </label>

      {allDepartments ? (
        <Notice tone="info">
          <strong>{allLabel} · {choices.length} {t("برامج","programs")}</strong>
          <p>{t("بعد اعتمادك، تظهر نسخة واحدة في التخصصات التالية","After approval, one file is shared with these programs")}</p>
          <ul className="mt-2 space-y-1 text-xs">{choices.map(p=><li key={p.id}><bdi>{p.department} · {p.name}</bdi></li>)}</ul>
        </Notice>
      ) : (
        <label className="block">
          <span className="mb-1 block text-xs font-bold text-slate-500">
            {t("حفظ المستند ضمن", "Save document to")}
          </span>
          <select
            className={inputClass}
            required
            disabled={!departmentId || uploading}
            value={programId}
            onChange={(e) => setProgramId(e.target.value)}
          >
            <option value="">
              {t(
                "اختر القسم كاملًا أو تخصصًا محددًا",
                "Choose the whole department or a program",
              )}
            </option>
            {choices.length>1&&choices.every(p=>p.canUpload)&&<option value="all">
              {t("القسم كاملًا", "Entire department")} ({choices.length})
            </option>}
            <optgroup label={t("تخصص محدد", "Specific program")}>
              {choices.filter(p=>p.canUpload).map((p) => (
                <option key={p.id} value={p.id} disabled={!p.canUpload}>
                  {p.name}
                </option>
              ))}
            </optgroup>
          </select>
        </label>
      )}
      {whole && !allDepartments && (
        <Notice tone="info">
          {t(
            "سيُتاح الملف لجميع تخصصات القسم النشطة وقت الرفع.",
            "All currently active programs in this department will have access.",
          )}
        </Notice>
      )}
      {programs&&!available.length&&<Notice>{t("لا توجد تخصصات نشطة مسندة لك. تواصل مع المدير لتفعيل الرفع.","No active program assignments. Contact an administrator to enable uploads.")}</Notice>}
      {allowed&&<p className="text-xs font-bold leading-6 text-blue-700 dark:text-blue-300">{t("يمكنك مراجعة الملف واعتماده بنفسك بعد الاستخراج.","You can review and approve your file after extraction.")}</p>}

      <label className="block">
        <span className="mb-1 block text-xs font-bold text-slate-500">
          {t(
            "الملف (PDF، Word، Excel، CSV، صور — حتى 30 ميغابايت)",
            "File (PDF, Word, Excel, CSV, images — up to 30 MB)",
          )}
        </span>
        <input
          type="file"
          multiple={!initialFile}
          disabled={uploading}
          accept={ACCEPT}
          required={!file}
          onChange={(e) => {
            choose(e.target.files);
            e.target.value = "";
          }}
          className="peer sr-only"
        />
        {!file ? (
          <span className="mt-2 flex cursor-pointer flex-col items-center gap-2 rounded-2xl border-2 border-dashed border-blue-200 bg-linear-to-b from-blue-50/90 to-white px-4 py-6 text-center transition hover:border-blue-500 peer-focus-visible:ring-2 dark:border-blue-800 dark:from-blue-950/50 dark:to-slate-900">
            <span className="rounded-2xl bg-white p-3 text-blue-600 shadow-sm dark:bg-blue-900 dark:text-blue-200">
              <CloudUpload size={26} />
            </span>
            <strong className="text-sm text-blue-700 dark:text-blue-200">
              {t(
                "اختر الملفات أو اسحبها هنا",
                "Choose files or drop them here",
              )}
            </strong>
            <span className="text-xs text-slate-500 dark:text-slate-300">
              {initialFile ? t("ملف واحد في كل مرة", "One file at a time") : t(
                "حتى ٢٠ ملفًا بنفس الوجهة والبيانات",
                "Up to 20 files with the same destination and metadata",
              )}
            </span>
          </span>
        ) : (
          <span className="flex cursor-pointer items-center gap-3 rounded-xl border border-blue-200 p-3 text-sm peer-focus-visible:ring-2">
            <FileCheck2
              size={20}
              className="shrink-0 text-blue-600 dark:text-blue-300"
            />
            <bdi className="min-w-0 flex-1 truncate">
              {files.length === 1
                ? file.name
                : files.length + t(" ملفات محددة", " files selected")}
            </bdi>
            <bdi className="text-xs text-slate-500">
              {formatBytes(files.reduce((size, f) => size + f.size, 0))}
            </bdi>
            <span className="font-bold text-blue-600">
              {t("تغيير", "Change")}
            </span>
          </span>
        )}
      </label>

      {files.length > 1 && (
        <div role="status" className="space-y-2 text-xs font-bold">
          {t("تم الرفع", "Uploaded")}{" "}
          {Object.values(results).filter((r) => r.id).length} / {files.length}
          <div className="h-1.5 overflow-hidden rounded-full bg-blue-100 dark:bg-blue-950">
            <div
              className="h-full bg-blue-600 transition-all"
              style={{
                width:
                  (100 * Object.values(results).filter((r) => r.id).length) /
                    files.length +
                  "%",
              }}
            />
          </div>
        </div>
      )}
      {files.length > 1 &&
        files.map((f, i) => (
          <div key={i} className="text-sm break-all">
            {f.name} ·{" "}
            {results[i]?.id ? (
              <Link
                className="text-blue-600 underline"
                href={"/document?docId=" + results[i].id+"&review=1"}
              >
                {t("متابعة ومراجعة","Track and review")}
              </Link>
            ) : (
              results[i]?.error || "…"
            )}
          </div>
        ))}
      {file && (
        <fieldset disabled={uploading} className="grid gap-3 sm:grid-cols-2">
          <legend className="mb-2 text-sm font-bold">
            {t(
              "تصنيف اختياري · راجع اقتراحات اسم الملف",
              "Optional metadata · check filename suggestions",
            )}
          </legend>
          {fields.type === "إحصاءات الطلبة" && (
            <p className="col-span-full text-sm text-amber-700 dark:text-amber-300">
              {t(
                "تحقّق من فترة الإحصاء قبل إدخال السنة. تاريخ الطباعة واسم الملف قد يختلفان عنها.",
                "Verify the reporting period before entering the year. File names and print dates can differ.",
              )}
            </p>
          )}
          {Object.entries({
            type: t("نوع المستند", "Document type"),
            year: t("العام الدراسي", "Academic year"),
            term: t("الفصل الدراسي", "Semester"),
            reference: t("الرقم المرجعي", "Reference"),
            keywords: t("كلمات مفتاحية", "Keywords"),
          }).map(([k, label]) => (
            k === "year" ? (
              <div key={k} className="text-sm">
                <label>
                  {label}
                  <input
                    ref={yearInput}
                    dir="ltr"
                    className={inputClass + " text-left tabular-nums"}
                    placeholder="YYYY-YYYY"
                    maxLength={32}
                    value={fields.year ?? ""}
                    aria-invalid={invalidYear}
                    onBlur={() => {
                      setCheckYear(true);
                      if (year !== null) setFields(prev => ({ ...prev, year }));
                    }}
                    onChange={e => setFields({ ...fields, year: e.target.value })}
                  />
                </label>
                {invalidYear && <p role="alert" className="mt-1 text-xs leading-6 text-red-700 dark:text-red-300">
                  {t("أدخل سنتين متتاليتين بينهما شرطة أو اترك الخانة فارغة.", "Enter two consecutive years separated by a dash, or leave blank.")}
                </p>}
                {suggestedYear && !fields.year && (
                  <button type="button" className="mt-2 text-xs font-bold text-blue-700 underline dark:text-blue-300"
                    onClick={() => setFields(prev => ({ ...prev, year: suggestedYear }))}>
                    {t("استخدام العام من اسم الملف", "Use year from file name")} <bdi dir="ltr">{suggestedYear}</bdi>
                  </button>
                )}
              </div>
            ) : k === "term" ? (
              <label key={k} className="text-sm">
                {label}
                <select className={inputClass} value={fields.term ?? ""}
                  onChange={e => setFields({ ...fields, term: e.target.value })}>
                  <option value="">{t("غير محدد", "Not specified")}</option>
                  <option value="1">{t("الفصل الأول", "First semester")}</option>
                  <option value="2">{t("الفصل الثاني", "Second semester")}</option>
                  <option value="3">{t("الفصل الصيفي", "Summer semester")}</option>
                </select>
              </label>
            ) : (
            <label key={k} className="text-sm">
              {label}
              <input
                className={inputClass}
                maxLength={k === "keywords" ? 400 : 120}
                value={fields[k] ?? ""}
                onChange={(e) => setFields({ ...fields, [k]: e.target.value })}
              />
            </label>
            )
          ))}
          {(error.includes("Duplicate file") ||
            Object.values(results).some((r) =>
              r.error?.includes("Duplicate file"),
            )) && (
            <label>
              <input
                type="checkbox"
                checked={duplicate}
                onChange={(e) => setDuplicate(e.target.checked)}
              />{" "}
              {t("أؤكد رفع الملفات المكررة", "Allow duplicate files")}
            </label>
          )}
        </fieldset>
      )}
      {uploading && files.length === 1 && (
        <progress className="w-full" aria-label={t("جارٍ الرفع", "Uploading")} />
      )}
      {uploading && files.length > 1 && (
        <p className="text-sm" role="status">
          {t("جارٍ رفع الملف", "Uploading file")} {current} / {files.length}
        </p>
      )}
      {files.some(isPdf) && (
        <PdfOptions
          value={pdfMode}
          onChange={setPdfMode}
          disabled={uploading}
        />
      )}
      <button
        type="submit"
        disabled={
          files.every((_, i) => results[i]?.id) ||
          !file ||
          !allowed ||
          uploading
        }
        className={`${buttonClass} w-full`}
      >
        {uploading
          ? t("جاري الرفع…", "Uploading…")
          : t("رفع وبدء الاستخراج", "Upload and extract")}
      </button>
    </form>
  );
}
