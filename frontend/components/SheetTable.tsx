"use client";

import { useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Maximize2, Minimize2, Pin, Sheet } from "lucide-react";
import { useApp } from "./AppShell";
import "./SheetTable.css";

type Row = {
  rowNumber: number;
  hidden?: boolean;
  cells: { columnNumber: number; text: string }[];
};

function columnLabel(n: number): string {
  let label = "";
  for (; n > 0; n = Math.floor((n - 1) / 26)) {
    label = String.fromCharCode(65 + (n - 1) % 26) + label;
  }
  return label;
}

function readSheet(content: string) {
  try {
    const sheet: { rows: Row[]; columnCount?: number } = JSON.parse(content);
    const rows = sheet.rows.filter(row => !row.hidden);
    let count = sheet.columnCount ?? 0;
    for (const row of rows) {
      for (const cell of row.cells) count = Math.max(count, cell.columnNumber);
    }
    if (!Number.isSafeInteger(count) || count < 1 || count > 16384) return null;
    const columns = Array.from({ length: count }, (_, i) => columnLabel(i + 1));
    return { rows, columns };
  } catch {
    return null;
  }
}

function SheetRow({ row, columns }: { row: Row; columns: string[] }) {
  const values = new Map(row.cells.map(cell => [cell.columnNumber, cell.text]));
  return (
    <tr>
      <th scope="row">{row.rowNumber}</th>
      {columns.map((column, index) => {
        const value = values.get(index + 1) ?? "";
        return <td key={column} dir="auto"><span>{value}</span></td>;
      })}
    </tr>
  );
}

export default function SheetTable({ content }: { content: string }) {
  const { t } = useApp();
  const sheet = useMemo(() => readSheet(content), [content]);
  const viewport = useRef<HTMLDivElement>(null);
  const [pinned, setPinned] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [page, setPage] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const scroll = useRef({ left: 0, top: 0 });
  if (!sheet) return <p role="alert">{t("تعذّر عرض الجدول. نزّل الملف الأصلي.", "Table unavailable. Download the original file.")}</p>;
  const { rows, columns } = sheet;
  const offset = pinned ? 1 : 0;
  const size = Math.max(1, Math.min(200, Math.floor(8000 / columns.length)));
  const pages = Math.max(1, Math.ceil((rows.length - offset) / size));
  const start = offset + page * size;
  const label = t("معاينة الجدول", "Table preview");

  function changePage(next: number) {
    setPage(next);
    if (viewport.current) viewport.current.scrollTop = 0;
  }

  function resize(open: boolean) {
    const view = viewport.current;
    if (view) scroll.current = { left: view.scrollLeft, top: view.scrollTop };
    setExpanded(open);
    if (open) dialog.current?.showModal();
    else dialog.current?.close();
    requestAnimationFrame(() => viewport.current?.scrollTo(scroll.current));
  }

  const grid = (
    <div className="archive-sheet">
      <div className="flex flex-wrap items-center gap-2 py-2 text-xs font-bold">
        <span className="me-auto inline-flex items-center gap-2 text-slate-600 dark:text-slate-300">
          <Sheet size={17} className="text-emerald-600 dark:text-emerald-400" />
          {t(`الصفوف · ${rows.length}  |  الأعمدة · ${columns.length}`, `${rows.length} rows · ${columns.length} columns`)}
        </span>
        <button type="button" aria-pressed={pinned} onClick={() => { setPinned(!pinned); changePage(0); }}>
          <Pin size={15} />{t("تثبيت الصف الأول", "Pin first row")}
        </button>
        <button type="button" onClick={() => resize(!expanded)}>
          {expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          {expanded ? t("تصغير", "Collapse") : t("توسيع", "Expand")}
        </button>
        <div className="flex gap-1" dir="ltr">
          {[-1, 1].map(sign => (
            <button key={sign} type="button"
              aria-label={sign < 0 ? t("تمرير لليسار", "Scroll left") : t("تمرير لليمين", "Scroll right")}
              onClick={() => {
                const view = viewport.current;
                if (view) view.scrollBy({ left: sign * view.clientWidth * 0.75 });
              }}>
              {sign < 0 ? <ArrowLeft size={16} /> : <ArrowRight size={16} />}
            </button>
          ))}
        </div>
      </div>
      <div className="archive-sheet-scroll" ref={viewport} dir="ltr" role="region" aria-label={label} tabIndex={0}>
        <table aria-label={label}>
          <thead>
            <tr><th />{columns.map(col => <th key={col} scope="col">{col}</th>)}</tr>
            {pinned && rows[0] && <SheetRow row={rows[0]} columns={columns} />}
          </thead>
          <tbody>
            {rows.slice(start, start + size).map(row => <SheetRow key={row.rowNumber} row={row} columns={columns} />)}
          </tbody>
        </table>
      </div>
      {pages > 1 && <div className="mt-2 flex items-center justify-center gap-3 text-xs">
        <button type="button" disabled={!page} onClick={() => changePage(page - 1)}>{t("السابق", "Previous")}</button>
        <bdi dir="ltr" aria-live="polite">{page + 1} / {pages}</bdi>
        <button type="button" disabled={page + 1 >= pages} onClick={() => changePage(page + 1)}>{t("التالي", "Next")}</button>
      </div>}
    </div>
  );
  return <>
    {!expanded && grid}
    <dialog ref={dialog} aria-label={label} onCancel={event => { event.preventDefault(); resize(false); }}
      className="fixed inset-0 m-auto h-[96dvh] max-h-none w-[98vw] max-w-none rounded-2xl bg-white p-3 text-slate-900 backdrop:bg-slate-950/60 sm:p-5 dark:bg-slate-900 dark:text-white">
      {expanded && grid}
    </dialog>
  </>;
}
