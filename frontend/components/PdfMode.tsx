"use client";
import { ScanText, FileText, WandSparkles, Info } from "lucide-react";
import { useId } from "react";
import { useApp } from "./AppShell";
export type PdfMode = "missing_text" | "native_only" | "all_pages";
export const isPdf = (file: File) => /\.pdf$/i.test(file.name);
export function PdfOptions({
  value,
  onChange,
  disabled,
}: {
  value: PdfMode;
  onChange: (mode: PdfMode) => void;
  disabled: boolean;
}) {
  const { t } = useApp();
  const name = useId();
  const modes = [
    [
      "missing_text",
      t("تلقائي (موصى به)", "Automatic (Recommended)"),
      t(
        "يحدّد تلقائيًا الصفحات التي تحتاج إلى التعرّف الضوئي.",
        "Automatically detect which pages need OCR.",
      ),
    ],
    [
      "native_only",
      t("بدون OCR", "Without OCR"),
      t(
        "يستخرج النص القابل للتحديد فقط دون التعرّف الضوئي.",
        "Extract existing selectable text without using OCR.",
      ),
    ],
    [
      "all_pages",
      t("مع OCR", "With OCR"),
      t(
        "يستخدم التعرّف الضوئي لكل الصفحات بما فيها الممسوحة ضوئيًا.",
        "Use OCR on every page, including scanned documents.",
      ),
    ],
  ] as const;
  return (
    <fieldset
      disabled={disabled}
      className="@container min-w-0 space-y-2 text-sm"
    >
      <legend className="mb-2 font-bold">
        {t("طريقة استخراج PDF", "PDF extraction method")}
      </legend>
      <div className="grid gap-2 @min-[31rem]:grid-cols-3">
        {modes.map(([id, title, description]) => {
          const Icon =
            id === "missing_text"
              ? WandSparkles
              : id === "all_pages"
                ? ScanText
                : FileText;
          return (
            <label
              key={id}
              className={
                "relative flex min-w-0 cursor-pointer items-start gap-2 rounded-xl border p-3 transition focus-within:ring-2 focus-within:ring-blue-400 @min-[31rem]:flex-col " +
                (value === id
                  ? "border-blue-500 bg-blue-50 text-blue-800 shadow-xs dark:bg-blue-950 dark:text-blue-200"
                  : "border-slate-200 hover:border-blue-300 dark:border-slate-700")
              }
            >
              <span className="flex w-full max-w-fit items-center justify-between gap-2 @min-[31rem]:max-w-none">
                <Icon size={18} className="hidden @min-[31rem]:block" />
                <input
                  type="radio"
                  name={name}
                  value={id}
                  checked={value === id}
                  onChange={() => onChange(id)}
                  className="mt-1 size-4 accent-blue-600 @min-[31rem]:mt-0"
                />
              </span>
              <span>
                <strong>{title}</strong>
                <span className="mt-1 block text-xs leading-5 text-slate-600 dark:text-slate-400">
                  {description}
                </span>
              </span>
            </label>
          );
        })}
      </div>
      {value === "native_only" && (
        <p
          role="status"
          className="flex items-start gap-2 rounded-lg bg-amber-50 p-3 text-xs leading-6 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
        >
          <Info size={16} className="mt-1 shrink-0" />
          {t(
            "لن يُقرأ النص داخل الصور بهذا الخيار. للملفات الممسوحة ضوئيًا اختر «تلقائي» أو «مع OCR».",
            "This skips text in images. For scans, choose Automatic or With OCR.",
          )}
        </p>
      )}
    </fieldset>
  );
}
