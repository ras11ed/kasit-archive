"use client";

import { FileUp } from "lucide-react";
import UploadForm from "@/components/UploadForm";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";

import AppShell, { useApp } from "@/components/AppShell";
import { Card } from "@/components/ui";

function Upload() {
  const { t } = useApp();
  const router = useRouter();
  const folder = useSearchParams().get("folder") ?? undefined;
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="flex items-center gap-4">
        <span className="hidden rounded-2xl bg-blue-600 p-3 text-white shadow-md shadow-blue-600/15 sm:block">
          <FileUp size={25} />
        </span>
        <div>
          <h1 className="text-2xl font-black">
            {t("رفع مستند", "Upload document")}
          </h1>
          <p className="mt-1 text-sm leading-6 text-slate-600 dark:text-slate-300">
            {t(
              "اختر الوجهة والملف، ثم راجع النص المستخرج قبل اعتماده.",
              "Choose a destination and file, then review the extracted text before approval.",
            )}
          </p>
        </div>
      </div>

      <Card>
        <UploadForm
          key={folder}
          initialFolder={folder}
          onUploaded={(id) => router.push(`/document?docId=${id}&review=1`)}
        />
      </Card>
    </div>
  );
}

export default function UploadPage() {
  return (
    <AppShell>
      <Suspense>
        <Upload />
      </Suspense>
    </AppShell>
  );
}
