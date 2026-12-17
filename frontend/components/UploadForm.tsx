"use client";

import {PdfOptions,isPdf,type PdfMode} from "./PdfMode";
import { suggestions } from "@/lib/upload-suggestions";
import Link from "next/link";
import { useEffect, useState } from "react";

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
  const [pdfMode,setPdfMode]=useState<PdfMode>("missing_text");
  const [files, setFiles] = useState<File[]>(initialFile ? [initialFile] : []);
  const file = files[0];
  const [results, setResults] = useState<
    Record<number, { id?: string; error?: string }>
  >({});
  const [current, setCurrent] = useState(0);
  const [fields, setFields] = useState<Record<string, string>>(
    initialFile ? suggestions(initialFile.name) : {},
  );
  const [duplicate, setDuplicate] = useState(false);
  function choose(list: FileList | null) {
    if (uploading) return;
    const selected = Array.from(list ?? []);
    if (selected.length > 20 || (initialFile && selected.length > 1)) {
      setError(t("تجاوزت عدد الملفات المسموح.", "Too many files."));
      return;
    }
    setFiles(selected);setPdfMode("missing_text");
    setError("");
    setDuplicate(false);
    setResults({});
    setFields(selected.length === 1 ? suggestions(selected[0].name) : {});
  }
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api<{ programs: Program[] }>("/api/programs")
      .then(({ programs }) => {
        setPrograms(programs);
        const target = programs.find(
          (p) =>
            p.canUpload &&
            (p.id === initialFolder || p.departmentId === initialFolder),
        );
        if (!target) return;
        setDepartmentId(target.departmentId);
        if (target.id === initialFolder) setProgramId(target.id);
        else if (
          programs.every((p) => p.departmentId !== initialFolder || p.canUpload)
        )
          setProgramId("all");
      })
      .catch((e) => setError(e.message));
  }, [initialFolder]);

  const departments = [
    ...new Map(programs?.map((p) => [p.departmentId, p])).values(),
  ];
  const allDepartments = departmentId === "all";
  const allLabel = t("جميع الأقسام", "All departments");
  const canUploadToAll =
    !!programs?.length && programs.every((p) => p.canUpload);
  const choices =
    programs?.filter(
      (p) => allDepartments || p.departmentId === departmentId,
    ) ?? [];
  const whole = allDepartments || programId === "all";
  const allowed = whole
    ? choices.length > 0 && choices.every((p) => p.canUpload)
    : choices.some((p) => p.id === programId && p.canUpload);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (uploading || !file || !allowed) return;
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
          form.append(key, value);
        if(isPdf(file))form.append("pdfMode",pdfMode);
        if (duplicate) form.append("allowDuplicate", "yes");
        form.append("file", file);
        if (whole) form.append("departmentId", departmentId);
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
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        choose(e.dataTransfer.files);
      }}
      onSubmit={submit}
      className="space-y-4"
    >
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
            setProgramId("");
            setError("");
          }}
        >
          <option value="">
            {programs === null
              ? t("جاري التحميل…", "Loading…")
              : t("اختر القسم", "Select a department")}
          </option>
          <option value="all" disabled={!canUploadToAll}>
            {allLabel}
          </option>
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
          {t(
            `سيُحفظ الملف مرة واحدة ويُتاح لجميع البرامج النشطة وقت الرفع (عدد الأقسام ${departments.length}، عدد البرامج ${choices.length}).`,
            `One shared file will be available to all ${choices.length} active programs across ${departments.length} departments at upload time.`,
          )}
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
            <option value="all" disabled={!choices.every((p) => p.canUpload)}>
              {t("القسم كاملًا", "Entire department")} ({choices.length})
            </option>
            <optgroup label={t("تخصص محدد", "Specific program")}>
              {choices.map((p) => (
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
      {programs &&
        ((!departmentId && !canUploadToAll) ||
          choices.some((p) => !p.canUpload)) && (
          <Notice tone="info">
            {t(
              "لرفع الملفات إلى الخيارات المعطّلة، تواصل مع مدير النظام لتفعيل الصلاحيات.",
              "Contact your administrator for access to disabled destinations.",
            )}
          </Notice>
        )}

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
            setError("");
          }}
          className={
            file
              ? "peer sr-only"
              : `${inputClass} file:me-3 file:rounded-md file:border-0 file:bg-blue-50 file:px-3 file:py-1 file:font-bold file:text-blue-700`
          }
        />
        {file && (
          <span className="flex cursor-pointer items-center gap-3 rounded-xl border border-blue-200 p-3 text-sm peer-focus-visible:ring-2">
            <bdi className="min-w-0 flex-1 truncate">{file.name}</bdi>
            <bdi className="text-xs text-slate-500">
              {formatBytes(file.size)}
            </bdi>
            <span className="font-bold text-blue-600">
              {t("تغيير", "Change")}
            </span>
          </span>
        )}
      </label>

      {!initialFile && (
        <p className="rounded-xl border border-dashed border-blue-300 p-3 text-sm">
          {t(
            "اسحب حتى ٢٠ ملفًا هنا. تنطبق البيانات والوجهة على المجموعة.",
            "Drop up to 20 files here. Metadata and destination apply to the batch.",
          )}
        </p>
      )}
      {files.length > 1 &&
        files.map((f, i) => (
          <div key={i} className="text-sm break-all">
            {f.name} ·{" "}
            {results[i]?.id ? (
              <Link
                className="text-blue-600 underline"
                href={"/document?docId=" + results[i].id}
              >
                {t("فتح", "Open")}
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
            year: t("العام 2026-2027", "Year 2026-2027"),
            term: t("الفصل 1، 2، 3", "Term 1, 2, 3"),
            reference: t("الرقم المرجعي", "Reference"),
            keywords: t("كلمات مفتاحية", "Keywords"),
          }).map(([k, label]) => (
            <label key={k} className="text-sm">
              {label}
              <input
                className={inputClass}
                maxLength={k === "keywords" ? 400 : 120}
                value={fields[k] ?? ""}
                onChange={(e) => setFields({ ...fields, [k]: e.target.value })}
              />
            </label>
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
      {uploading && (
        <progress className="w-full" value={current} max={files.length} />
      )}
      {files.some(isPdf)&&<PdfOptions value={pdfMode} onChange={setPdfMode} disabled={uploading}/>}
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
