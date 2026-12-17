"use client";
import { useState } from "react";
import { useApp } from "./AppShell";
import { readingDirection } from "@/lib/render-content";

type Cell = {
  text: string;
  isHeader: boolean;
  isOrigin: boolean;
  rowSpan: number;
  columnSpan: number;
};
type Table = {
  tableId: string;
  caption: string;
  direction: "auto" | "rtl" | "ltr";
  editable: boolean;
  issues: string[];
  grid: (Cell | null)[][] | null;
  headerReview: {
    headerRowCount: number;
    issues: string[];
    warnings: string[];
    columns: { labels: string[]; samples: (string | null)[] }[];
  };
};
export type View = {
  signature: string;
  draftHash: string;
  content: string;
  version: string | null;
  issue: string;
  tables: Table[];
  runs: string[];
  unsupportedMarkdown: boolean;
  notes: {
    kind: string;
    tableId: string;
    rowNumber: number;
    columnNumber: number | null;
    proposedValue?: string;
    sourceText?: string;
  }[];
};
export type Action = Record<string, unknown>;
const control =
  "rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-bold hover:bg-blue-50 disabled:opacity-40 dark:border-slate-600 dark:hover:bg-slate-800";
const field =
  "w-full rounded-md border border-blue-400 bg-white p-2 text-sm text-slate-900 focus:ring-2 focus:ring-blue-400 dark:bg-slate-900 dark:text-white";
const apply =
  "rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-40";
type Props = {
  send: (a: Action) => Promise<boolean>;
  dirty: boolean;
  mark: (v: boolean) => void;
};

export function TableEditor({
  view,
  send,
  dirty,
  mark,
}: Props & { view: View }) {
  const { t } = useApp();
  const [index, setIndex] = useState(0);
  const [textIndex, setTextIndex] = useState<number>();
  const [value, setValue] = useState("");
  const table = view.tables[index] ?? view.tables[0];
  return (
    <div className="space-y-3">
      {view.issue && (
        <p
          role="alert"
          className="rounded-lg bg-red-500/10 p-3 text-sm text-red-600 dark:text-red-300"
        >
          {t(
            "الاعتماد متوقف. أصلح بنية الجدول أولًا.",
            "Approval blocked. Correct the table structure first.",
          )}{" "}
          {view.issue}
        </p>
      )}
      {view.unsupportedMarkdown && (
        <p className="text-sm">
          {t(
            "جداول الفواصل النصية للعرض فقط. يتطلب تحريرها استخراجًا بصيغة جدول مدعومة.",
            "Pipe tables are read-only. A supported table extraction is needed.",
          )}
        </p>
      )}
      {view.tables.length > 1 && (
        <div className="flex flex-wrap gap-1">
          {view.tables.map((x, i) => (
            <button
              key={x.tableId}
              disabled={dirty}
              aria-pressed={index === i}
              className={i === index ? apply : control}
              onClick={() => setIndex(i)}
            >
              {t("جدول", "Table")} {i + 1}
              {x.issues.length ? " ⚠" : ""}
            </button>
          ))}
        </div>
      )}
      {table && (
        <fieldset className="min-w-0" disabled={textIndex !== undefined}>
          <Grid
            key={table.tableId + view.draftHash}
            {...{ table, send, dirty, mark }}
          />
        </fieldset>
      )}
      {view.notes.length > 0 && (
        <details className="rounded-lg bg-amber-500/10 p-3 text-sm">
          <summary className="cursor-pointer font-bold">
            {t(
              "ملاحظات الاستخراج الأصلي · لم تُطبّق",
              "Original extraction notes · not applied",
            )}{" "}
            ({view.notes.length})
          </summary>
          {view.notes.map((n, i) => (
            <p key={i} className="mt-2 break-words">
              {n.tableId} · {t("صف", "Row")} {n.rowNumber} ·{" "}
              {n.columnNumber ?? t("العمود غير محدد", "Unknown column")} ·{" "}
              {n.kind === "table_cell_suggestion"
                ? t("اقتراح", "Suggestion")
                : t("نص غير موزع", "Unplaced text")}{" "}
              — <bdi>{n.proposedValue ?? n.sourceText}</bdi>
            </p>
          ))}
        </details>
      )}
      {view.runs.length > 0 && (
        <details open={!table} className="text-sm">
          <summary className="cursor-pointer font-bold">
            {t("تحرير النص", "Edit text")}
          </summary>
          {view.runs.map((s, i) =>
            textIndex === i ? (
              <div key={i} className="my-2 space-y-2">
                <textarea
                  autoFocus
                  aria-label={t("النص", "Text")}
                  rows={Math.min(15, s.split("\n").length + 2)}
                  dir="auto"
                  className={field}
                  value={value}
                  onChange={(e) => {
                    setValue(e.target.value);
                    mark(true);
                  }}
                />
                <button
                  className={apply}
                  onClick={async () => {
                    if (
                      value === s ||
                      (await send({ kind: "text", index: i, text: value }))
                    ) {
                      setTextIndex(undefined);
                      mark(false);
                    }
                  }}
                >
                  {t("حفظ", "Save")}
                </button>{" "}
                <button
                  className={control}
                  onClick={() => {
                    setTextIndex(undefined);
                    mark(false);
                  }}
                >
                  {t("إلغاء", "Cancel")}
                </button>
              </div>
            ) : (
              <button
                key={i}
                disabled={dirty}
                className="block w-full whitespace-pre-wrap rounded-lg p-2 text-start wrap-anywhere hover:bg-blue-500/10"
                dir="auto"
                onClick={() => {
                  setTextIndex(i);
                  setValue(s);
                  mark(true);
                }}
              >
                {s || t("نص فارغ", "Empty text")}
              </button>
            ),
          )}
        </details>
      )}
      {!table && !view.runs.length && !view.unsupportedMarkdown && (
        <p>
          {t(
            "لا يوجد نص يمكن تعديله بأمان. راجع المصدر.",
            "No safe editable text. Check the source.",
          )}
        </p>
      )}
    </div>
  );
}

function Grid({ table, send, dirty, mark }: Props & { table: Table }) {
  const { t, lang } = useApp();
  const [start, startAt] = useState([0, 0]),
    [end, endAt] = useState([0, 0]);
  const [range, setRange] = useState(false);
  const [mode, setMode] = useState<"cell" | "merge" | "headers" | null>(null);
  const [value, setValue] = useState("");
  const [paths, setPaths] = useState<string[][]>([]);
  const [replace, setReplace] = useState(false);
  const [asHeader, setAsHeader] = useState(false);
  const { grid, tableId, headerReview: h } = table;
  if (!grid?.length || !table.editable)
    return (
      <p className="rounded-lg bg-amber-500/10 p-3 text-sm">
        {t(
          "لا يمكن تحديد حدود هذا الجدول بأمان. الجداول المتداخلة أو الناقصة تحتاج مراجعة مستقلة.",
          "Ambiguous or nested table boundaries. Separate structural review is required.",
        )}
      </p>
    );
  const rtl =
    table.direction === "rtl" ||
    (table.direction === "auto" &&
      (readingDirection(
        grid
          .slice(0, 5)
          .map((row) => row.map((c) => c?.text).join(" "))
          .join(" "),
      ) === "rtl" ||
        lang === "ar"));
  const [r, c] = start,
    cell = grid[r]?.[c];
  const rowNumber = r + 1,
    columnNumber = c + 1;
  const top = Math.min(r, end[0]),
    left = Math.min(c, end[1]),
    bottom = Math.max(r, end[0]),
    right = Math.max(c, end[1]);
  const multi = top !== bottom || left !== right;
  const selected = (i: number, j: number) =>
    i >= top && i <= bottom && j >= left && j <= right;
  const pick = (i: number, j: number, extend = false) => {
    if (dirty) return;
    if (extend || range) {
      setMode(null);
      endAt([i, j]);
      setRange(false);
      return;
    }
    startAt([i, j]);
    endAt([i, j]);
    setValue(grid[i][j]?.text ?? "");
    setMode("cell");
    setAsHeader(false);
  };
  function cancel() {
    mark(false);
    setMode(null);
    setRange(false);
  }
  async function run(a: Action) {
    if (await send(a)) {
      cancel();
      startAt([0, 0]);
      endAt([0, 0]);
    }
  }
  const structure = (operation: Action) =>
    run({ kind: "structure", tableId, operation });
  const at = { rowNumber, columnNumber };
  const saveCell = () =>
    cell
      ? run({ kind: "cell", tableId, ...at, text: value })
      : structure({
          kind: "fill_cell",
          ...at,
          text: value,
          isHeader: asHeader,
        });
  const confirmDelete = () =>
    window.confirm(
      t("سيُحذف المحتوى المحدد. متابعة؟", "Delete the selected content?"),
    );
  const button = (label: string, fn: () => void, off = false) => (
    <button className={control} disabled={dirty || off} onClick={fn}>
      {label}
    </button>
  );
  const missing = table.issues.includes("uncovered_cell");
  return (
    <div className="min-w-0 space-y-2">
      {table.caption && <h4 className="font-bold">{table.caption}</h4>}
      {missing && (
        <p className="rounded-lg bg-amber-500/10 p-2 text-xs">
          {t(
            "اختر كل خانة برتقالية لإدخال قيمتها أو تأكيد تركها فارغة.",
            "Select each orange gap. Enter a value or explicitly confirm a blank.",
          )}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-1">
        <bdi className="rounded-md bg-blue-500/10 px-2 py-1 text-xs font-bold">
          R{rowNumber} C{columnNumber}
        </bdi>
        {button(
          range
            ? t("اختر آخر خلية", "Pick last cell")
            : t("تحديد نطاق", "Select range"),
          () => {
            setMode(null);
            setRange(!range);
          },
        )}
        {button(
          t("دمج", "Merge"),
          () => {
            setValue("");
            setMode("merge");
            mark(true);
          },
          !multi,
        )}
        {button(
          t("فك الدمج", "Split"),
          () => structure({ kind: "split", ...at }),
          !cell || cell.rowSpan * cell.columnSpan === 1,
        )}
        {button(
          cell?.isHeader
            ? t("تحويل لبيانات", "Make data")
            : t("تحويل لعنوان", "Make header"),
          () =>
            structure({ kind: "set_header", ...at, isHeader: !cell?.isHeader }),
          !cell,
        )}
        {button(
          t("العناوين", "Headers"),
          () => {
            setPaths(h.columns.map((x) => x.labels));
            setReplace(false);
            setMode("headers");
            mark(true);
          },
          !!h.issues.length,
        )}
      </div>
      <div className="flex flex-wrap gap-1">
        {button(t("+ صف أعلى", "+ Row above"), () =>
          structure({ kind: "insert_row", rowNumber }),
        )}
        {button(t("+ صف أسفل", "+ Row below"), () =>
          structure({
            kind: "insert_row",
            rowNumber: rowNumber + (cell?.rowSpan ?? 1),
          }),
        )}
        {button(
          t("حذف صف", "Delete row"),
          () => {
            if (confirmDelete())
              void structure({ kind: "delete_row", rowNumber });
          },
          grid.length === 1,
        )}
        {button(t("+ عمود يسار", "+ Column left"), () =>
          structure({
            kind: "insert_column",
            columnNumber: columnNumber + (rtl ? (cell?.columnSpan ?? 1) : 0),
          }),
        )}
        {button(t("+ عمود يمين", "+ Column right"), () =>
          structure({
            kind: "insert_column",
            columnNumber: columnNumber + (rtl ? 0 : (cell?.columnSpan ?? 1)),
          }),
        )}
        {button(
          t("حذف عمود", "Delete column"),
          () => {
            if (confirmDelete())
              void structure({ kind: "delete_column", columnNumber });
          },
          grid[0].length === 1,
        )}
        {button(t("استعادة الجدول", "Reset table"), () => {
          if (
            window.confirm(
              t(
                "استعادة هذا الجدول من الاستخراج الأصلي؟",
                "Restore only this table from extraction?",
              ),
            )
          )
            void run({ kind: "reset", tableId });
        })}
      </div>
      {h.issues.length > 0 && (
        <p className="text-xs text-slate-500">
          {t(
            "لاستبدال العناوين يجب فصل صفوف العناوين عن البيانات دون دمج بينهما.",
            "Header replacement needs distinct header and data rows with no spans between them.",
          )}
        </p>
      )}
      {mode === "merge" && (
        <div className="space-y-2">
          <label className="text-sm">
            {t(
              "أدخل القيمة النهائية. ستُستبدل جميع قيم النطاق.",
              "Enter the final value. All selected values will be replaced.",
            )}
            <input
              autoFocus
              dir="auto"
              className={field}
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          </label>
          <button
            className={apply}
            onClick={() =>
              structure({
                kind: "merge",
                rowNumber: top + 1,
                columnNumber: left + 1,
                endRowNumber: bottom + 1,
                endColumnNumber: right + 1,
                text: value,
              })
            }
          >
            {value
              ? t("تأكيد الدمج", "Confirm merge")
              : t("دمج وتركها فارغة", "Merge as blank")}
          </button>{" "}
          <button className={control} onClick={cancel}>
            {t("إلغاء", "Cancel")}
          </button>
        </div>
      )}

      {mode === "headers" && (
        <div className="space-y-2 rounded-xl bg-blue-500/5 p-3 text-sm">
          <p>
            {t(
              "راجع مسار كل عمود من الأعلى للأسفل. العناوين المتماثلة قد تندمج.",
              "Review each column from top to bottom. Matching labels may merge.",
            )}
          </p>
          <div className="max-h-72 overflow-auto">
            {paths.map((path, i) => (
              <div key={i} className="mb-3">
                <b>
                  {t("عمود", "Column")} {i + 1}
                </b>{" "}
                · <bdi>{h.columns[i].samples.join(" · ")}</bdi>
                {path.map((label, j) => (
                  <input
                    className={field}
                    dir="auto"
                    key={j}
                    aria-label={
                      t("عنوان", "Header") + " " + (i + 1) + " / " + (j + 1)
                    }
                    value={label}
                    onChange={(e) => {
                      setReplace(false);
                      setPaths(
                        paths.map((a, k) =>
                          k === i
                            ? a.map((v, l) => (l === j ? e.target.value : v))
                            : a,
                        ),
                      );
                    }}
                  />
                ))}
                <button
                  className={control}
                  disabled={path.length >= h.headerRowCount}
                  onClick={() => {
                    setReplace(false);
                    setPaths(paths.map((a, k) => (k === i ? [...a, ""] : a)));
                  }}
                >
                  + {t("مستوى", "Level")}
                </button>
                <button
                  className={control}
                  disabled={path.length <= 1}
                  onClick={() => {
                    setReplace(false);
                    setPaths(
                      paths.map((a, k) => (k === i ? a.slice(0, -1) : a)),
                    );
                  }}
                >
                  − {t("مستوى", "Level")}
                </button>
              </div>
            ))}
          </div>
          <div className="max-h-28 overflow-auto">
            {h.columns.flatMap((x, i) =>
              x.labels.map((v, j) =>
                v && v !== paths[i][j] ? (
                  <p key={i + "-" + j}>
                    <bdi>{v}</bdi> →{" "}
                    <bdi>{paths[i][j] || t("إزالة", "Remove")}</bdi>
                  </p>
                ) : null,
              ),
            )}
          </div>
          <label className="block">
            <input
              type="checkbox"
              checked={replace}
              onChange={(e) => setReplace(e.target.checked)}
            />{" "}
            {t(
              "أؤكد استبدال العناوين وإزالة القيم المستبعدة",
              "Replace headers and discard displaced labels",
            )}
          </label>
          <button
            className={apply}
            disabled={!replace}
            onClick={() =>
              structure({
                kind: "replace_headers",
                columns: paths,
                headerRowCount: h.headerRowCount,
              })
            }
          >
            {t("تطبيق", "Apply")}
          </button>{" "}
          <button className={control} onClick={cancel}>
            {t("إلغاء", "Cancel")}
          </button>
        </div>
      )}
      <p className="text-xs text-slate-500">
        {t(
          "انقر للتحرير، وShift لتحديد نطاق. Enter للحفظ وEsc للإلغاء.",
          "Click to edit. Shift-click a range. Enter saves, Esc cancels.",
        )}
      </p>
      <div
        className="max-h-[52vh] overflow-auto rounded-lg border border-slate-300 dark:border-slate-600"
        dir={rtl ? "rtl" : "ltr"}
      >
        <table className="w-full border-collapse text-sm">
          <thead className="sticky top-0 z-10 bg-slate-100 dark:bg-slate-800">
            <tr>
              <th />
              {grid[0].map((_, j) => (
                <th className="p-1 text-xs" key={j}>
                  {j + 1}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {grid.map((row, i) => (
              <tr key={i}>
                <th className="sticky start-0 bg-slate-100 px-2 text-xs dark:bg-slate-800">
                  {i + 1}
                </th>
                {row.map((x, j) => {
                  if (x && !x.isOrigin) return null;
                  const hot = mode === "cell" && i === r && j === c;
                  const label = "R" + (i + 1) + " C" + (j + 1);
                  return (
                    <td
                      key={j}
                      rowSpan={x?.rowSpan}
                      colSpan={x?.columnSpan}
                      className={
                        "min-w-24 border border-slate-300 dark:border-slate-600 " +
                        (selected(i, j)
                          ? "bg-blue-500/20 outline-2 -outline-offset-2 outline-blue-500 "
                          : "") +
                        (!x
                          ? "bg-amber-400/25"
                          : x.isHeader
                            ? "bg-blue-500/10 font-bold"
                            : "")
                      }
                    >
                      {hot ? (
                        <div className="min-w-40 p-1">
                          <textarea
                            autoFocus
                            dir="auto"
                            aria-label={label}
                            className={field}
                            rows={2}
                            value={value}
                            onChange={(e) => {
                              setValue(e.target.value);
                              mark(true);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Escape") cancel();
                              if (
                                e.key === "Enter" &&
                                !e.shiftKey &&
                                !e.nativeEvent.isComposing
                              ) {
                                e.preventDefault();
                                if (!x || dirty) void saveCell();
                                else cancel();
                              }
                            }}
                          />
                          {!x && (
                            <label className="block text-xs">
                              <input
                                type="checkbox"
                                checked={asHeader}
                                onChange={(e) => {
                                  setAsHeader(e.target.checked);
                                  mark(true);
                                }}
                              />
                              {t("عنوان", "Header")}
                            </label>
                          )}
                          <button
                            className={apply}
                            disabled={!!x && !dirty}
                            onClick={saveCell}
                          >
                            {!x && !value
                              ? t("إضافة فارغة", "Insert blank")
                              : t("حفظ", "Save")}
                          </button>{" "}
                          <button className={control} onClick={cancel}>
                            {t("إلغاء", "Cancel")}
                          </button>
                        </div>
                      ) : (
                        <button
                          aria-label={label}
                          aria-pressed={selected(i, j)}
                          className="block min-h-10 w-full max-w-80 whitespace-pre-wrap p-2 text-start wrap-anywhere hover:bg-blue-500/10"
                          onClick={(e) => pick(i, j, e.shiftKey)}
                        >
                          <bdi>{x ? x.text : t("مفقودة +", "Missing +")}</bdi>
                        </button>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
