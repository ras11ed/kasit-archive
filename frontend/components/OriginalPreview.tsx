"use client";
import { ExternalLink } from "lucide-react";
import Image from "next/image";

import { useApp } from "./AppShell";

// Shows the original upload: PDFs and images inline, other formats as a download link.
export default function OriginalPreview({
  id,
  fileType,
  fileName,
}: {
  id: string;
  fileType: string;
  fileName: string;
}) {
  const { t } = useApp();
  const src = `/api/documents/${id}/file`;

  if (fileType === "application/pdf") {
    return (
      <div className="space-y-2">
        <a
          href={src}
          target="_blank"
          rel="noopener"
          className="inline-flex items-center gap-1 text-xs font-bold text-blue-600 hover:underline dark:text-blue-300"
        >
          <ExternalLink size={14} />
          {t("فتح الأصل في نافذة مستقلة", "Open original in a new tab")}
        </a>
        <iframe
          src={src + "#view=Fit"}
          title={fileName}
          className="h-[48dvh] lg:h-[74dvh] w-full rounded-lg border border-slate-200 bg-white dark:border-slate-800"
        />
      </div>
    );
  }

  if (fileType.startsWith("image/") && fileType !== "image/tiff") {
    return (
      <Image
        unoptimized
        width={1200}
        height={900}
        src={src}
        alt={fileName}
        className="h-auto max-h-[75vh] w-full rounded-lg border border-slate-200 object-contain dark:border-slate-800"
      />
    );
  }

  return (
    <a
      href={src}
      download={fileName}
      className="text-sm font-bold text-blue-600 hover:underline"
    >
      {t("تنزيل الملف الأصلي", "Download original file")} — {fileName}
    </a>
  );
}
