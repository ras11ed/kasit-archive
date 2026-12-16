"use client";
import { useState } from "react";
import { useApp } from "./AppShell";
import { api, buttonClass, inputClass, Card, Notice } from "./ui";
import type { Evidence } from "@/lib/workspace";
import type { ContentUnit } from "./RichContent";
import type { Change } from "diff";

export default function Compare({ files }: { files: Evidence[] }) {
  const { t } = useApp();
  const [ids, setIds] = useState(["", ""]);
  const [options, setOptions] = useState<[string, string][]>([]);
  const [changes, setChanges] = useState<Change[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const choices = new Map(
    files.map((f) => [f.id, f.name + " · v" + f.revision] as const),
  );
  async function select(i: number, id: string) {
    setChanges([]);
    setIds(i ? [ids[0], id] : [id, ""]);
    if (i) return;
    setOptions([]);
    if (!id) return;
    setBusy(true);
    try {
      const r = await api<{
        document: {
          versions: {
            id: string;
            fileName: string;
            status: string;
            revision: number;
          }[];
        };
      }>("/api/documents/" + id);
      setOptions(
        r.document.versions
          .filter((v) => v.status === "indexed" && v.id !== id)
          .map((v) => [v.id, v.fileName + " · v" + v.revision]),
      );
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function compare() {
    setBusy(true);
    setError("");
    try {
      const { diffLines } = await import("diff");
      const [a, b] = await Promise.all(
        ids.map(async (id) =>
          (
            await api<{ units: ContentUnit[] }>(
              "/api/documents/" + id + "/review",
            )
          ).units
            .map((u) => u.content)
            .join("\n\n"),
        ),
      );
      if (a.length + b.length > 1500000)
        throw Error(t("النص كبير جدًا للمقارنة.", "Text too long."));
      const diff = diffLines(a, b, { timeout: 1500, maxEditLength: 5000 });
      if (!diff)
        throw Error(t("تجاوزت المقارنة حد الوقت.", "Comparison timed out."));
      setChanges(diff);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card title={t("مقارنة نصّين أو إصدارين", "Compare documents or versions")}>
      <div className="grid gap-2 md:grid-cols-2">
        {ids.map((id, i) => (
          <select
            className={inputClass + " min-w-0"}
            key={i}
            disabled={busy}
            value={id}
            onChange={(e) => select(i, e.target.value)}
          >
            <option value="">
              {i
                ? t(
                    "المستند الثاني أو إصدار سابق",
                    "Second file or earlier revision",
                  )
                : t("المستند الأول", "First document")}
            </option>
            {[...(i ? options : []), ...choices]
              .filter(([key]) => !i || key !== ids[0])
              .map(([key, name]) => (
                <option value={key} key={key}>
                  {name}
                </option>
              ))}
          </select>
        ))}
      </div>
      <button
        className={buttonClass + " mt-3"}
        disabled={!ids.every(Boolean) || busy}
        onClick={compare}
      >
        {busy ? "…" : t("مقارنة", "Compare")}
      </button>
      {error && <Notice>{error}</Notice>}
      {!!changes.length && (
        <div className="mt-4 max-h-96 overflow-auto text-sm">
          <p className="mb-2 font-bold">
            {t(
              "من الأول إلى الثاني، الأخضر إضافة والأحمر حذف",
              "First to second. Green additions and red deletions",
            )}
          </p>
          {!changes.some((c) => c.added || c.removed) && (
            <p>{t("النصان متطابقان", "Identical text")}</p>
          )}
          {changes.map((c, i) => (
            <p
              key={i}
              dir="auto"
              className={
                "whitespace-pre-wrap break-words p-2 " +
                (c.added
                  ? "bg-emerald-500/20"
                  : c.removed
                    ? "bg-rose-500/20 line-through"
                    : "opacity-70")
              }
            >
              {c.value}
            </p>
          ))}
        </div>
      )}
    </Card>
  );
}
