import { load } from "cheerio";
import { Marked, type Token } from "marked";
import { z } from "zod";
import { contentHash, type ReviewableUnit } from "./reviewable-document.js";
import {
  editReviewTableCell,
  editReviewTableStructure,
  readReviewTables,
  reviewTableRanges,
  type TableStructureEdit,
} from "./review-table-cells.js";
import { validateReviewedTables } from "./validate-reviewed-tables.js";

const md = new Marked({ gfm: true });
const pos = z.number().int().positive();
const input = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("read") }),
  z.object({
    kind: z.literal("cell"),
    tableId: z.string(),
    rowNumber: pos,
    columnNumber: pos,
    text: z.string(),
  }),
  z.object({
    kind: z.literal("structure"),
    tableId: z.string(),
    operation: z.unknown(),
  }),
  z.object({ kind: z.literal("reset"), tableId: z.string() }),
  z.object({
    kind: z.literal("text"),
    index: z.number().int().nonnegative(),
    text: z.string(),
  }),
  z.object({ kind: z.literal("history"), content: z.string() }),
]);

// Expose only editable text runs. Never reserialize surrounding formatting or code.
function textRuns(unit: ReviewableUnit, source: string) {
  const runs: {
    start: number;
    end: number;
    text: string;
    mode: "plain" | "html" | "markdown";
  }[] = [];
  if (unit.contentFormat === "plain_text")
    return [
      { start: 0, end: source.length, text: source, mode: "plain" as const },
    ];
  function html(fragment: string, offset: number) {
    const $ = load(fragment, { sourceCodeLocationInfo: true }, false);
    $.root()
      .find("*")
      .addBack()
      .contents()
      .each((_, node) => {
        if (
          node.type !== "text" ||
          !node.data.trim() ||
          $(node).parents("table,script,style,template,code,pre,noscript")
            .length
        )
          return;
        const loc = node.sourceCodeLocation;
        if (loc)
          runs.push({
            start: offset + loc.startOffset,
            end: offset + loc.endOffset,
            text: node.data,
            mode: "html",
          });
      });
  }
  if (unit.contentFormat === "html") html(source, 0);
  if (unit.contentFormat === "markdown") {
    const normalized = source.replace(/\r\n?/g, "\n");
    const offsets: number[] = [];
    for (let i = 0; i < source.length; i++) {
      offsets.push(i);
      if (source[i] === "\r" && source[i + 1] === "\n") i++;
    }
    offsets.push(source.length);
    function visit(tokens: Token[], start: number, limit: number) {
      let cursor = start;
      for (const token of tokens) {
        const at = normalized.indexOf(token.raw, cursor);
        if (at < 0 || at + token.raw.length > limit) return;
        cursor = at + token.raw.length;
        if (token.type === "html" && token.block)
          html(source.slice(offsets[at], offsets[cursor]), offsets[at]);
        else if (token.type === "list") visit(token.items, at, cursor);
        else if ("tokens" in token && token.tokens?.length)
          visit(token.tokens, at, cursor);
        else if (
          token.type === "text" &&
          token.raw.trim() &&
          !/[<>]/.test(token.raw)
        )
          runs.push({
            start: offsets[at],
            end: offsets[cursor],
            text: token.raw,
            mode: "markdown",
          });
      }
    }
    visit(md.lexer(normalized), 0, normalized.length);
  }
  return runs.sort((a, b) => a.start - b.start);
}

export function visualReview(
  unit: ReviewableUnit,
  draft: string,
  expectedDraftHash: string,
  action: unknown,
) {
  if (
    unit.reviewStatus !== "pending_review" ||
    unit.sourceContentHash !== contentHash(unit.content)
  )
    throw Error("Review baseline changed.");
  if (contentHash(draft) !== expectedDraftHash) throw Error("Draft changed.");
  const op = input.parse(action);
  const rich =
    unit.contentFormat === "html" || unit.contentFormat === "markdown";
  if (!rich && unit.contentFormat !== "plain_text")
    throw Error("This format requires separate review.");
  let content = draft;
  if (op.kind === "cell")
    content = editReviewTableCell(unit, draft, { ...op, expectedDraftHash });
  if (op.kind === "structure")
    content = editReviewTableStructure(unit, draft, {
      tableId: op.tableId,
      expectedDraftHash,
      operation: op.operation as TableStructureEdit["operation"],
    });
  if (op.kind === "reset") {
    const range = (s: string) =>
      reviewTableRanges(unit, s).find((t) => t.tableId === op.tableId)
        ?.sourceRange;
    const a = range(draft),
      b = range(unit.content);
    if (!a || !b) throw Error("Table boundaries unavailable.");
    content =
      draft.slice(0, a.start) +
      unit.content.slice(b.start, b.end) +
      draft.slice(a.end);
  }
  if (op.kind === "history") content = op.content;
  if (op.kind === "text") {
    const run = textRuns(unit, draft)[op.index];
    if (!run) throw Error("Text location unavailable.");
    let value = op.text;
    if (run.mode !== "plain")
      value = value
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;");
    if (run.mode === "markdown")
      value = value.replace(/[\\*_`\[\]~|#]/g, "\\$&");
    content = draft.slice(0, run.start) + value + draft.slice(run.end);
    if (rich) {
      const tables = (s: string) =>
        reviewTableRanges(unit, s).map(
          (x) =>
            x.sourceRange && s.slice(x.sourceRange.start, x.sourceRange.end),
        );
      if (JSON.stringify(tables(content)) !== JSON.stringify(tables(draft)))
        throw Error("Text change would affect tables.");
    }
  }
  const view = rich
    ? readReviewTables(unit, content)
    : { draftHash: contentHash(content), tables: [] };
  let issue = "";
  try {
    validateReviewedTables(unit, content);
  } catch (e) {
    issue = e instanceof Error ? e.message : "Invalid table";
  }
  const notes = unit.regions.filter(
    (r): r is Record<string, unknown> =>
      !!r &&
      typeof r === "object" &&
      "kind" in r &&
      (r.kind === "table_cell_suggestion" ||
        r.kind === "unplaced_table_source_text"),
  );
  return {
    ...view,
    content,
    issue,
    notes,
    runs: textRuns(unit, content).map((x) => x.text),
    unsupportedMarkdown:
      unit.contentFormat === "markdown" &&
      md.lexer(content).some((t) => t.type === "table"),
  };
}
