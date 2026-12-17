"use client";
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
    <fieldset disabled={disabled} className="space-y-2 text-sm">
      <legend className="mb-2 font-bold">
        {t("طريقة استخراج PDF", "PDF extraction method")}
      </legend>
      {modes.map(([id, title, description]) => (
        <label
          key={id}
          className={
            "flex cursor-pointer items-start gap-3 rounded-xl border p-3 " +
            (value === id
              ? "border-blue-500 bg-blue-500/5"
              : "border-slate-200 dark:border-slate-700")
          }
        >
          <input
            type="radio"
            name={name}
            value={id}
            checked={value === id}
            onChange={() => onChange(id)}
            className="mt-1 accent-blue-600"
          />
          <span>
            <strong>{title}</strong>
            <span className="block text-xs leading-5 text-slate-500 dark:text-slate-400">
              {description}
            </span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
