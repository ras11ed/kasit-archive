import { load } from "cheerio";
import { Marked } from "marked";
import { z } from "zod";
import { expandAnalyticsTable } from "./analytics-facts.js";
import { tableToData } from "./build-index-document.js";
import { validateReviewedTables } from "./validate-reviewed-tables.js";
import { contentHash, type ContentReference, type ReviewableUnit } from "./reviewable-document.js";

const markdown = new Marked({ gfm: true });

export interface ReviewTable {
  tableId: string;
  reference: ContentReference;
  caption: string;
  direction: "rtl" | "ltr" | "auto";
  grid: ReturnType<typeof expandAnalyticsTable> | null;
  issues: string[];
  editable: boolean;
}

function describeHeaders(grid: ReviewTable["grid"]) {
  let headerRowCount = 0;
  if (grid) {
    for (const row of grid) {
      const knownCells = row.filter(cell => cell !== null);
      if (!knownCells.length || !knownCells.every(cell => cell.isHeader)) break;
      headerRowCount++;
    }
  }
  const issues: string[] = [];
  const warnings: string[] = [];
  if (grid?.slice(0, headerRowCount).some(row => row.some(cell => cell === null))) warnings.push("missing_header_cells");
  if (!headerRowCount) issues.push("header_rows_not_identified");
  if (grid && headerRowCount === grid.length) issues.push("data_rows_not_identified");
  if (headerRowCount > 20) issues.push("too_many_header_levels");
  if (grid?.slice(0, headerRowCount).some(row => row.some(cell =>
    cell && cell.sourceRowNumber + cell.rowSpan - 1 > headerRowCount))) {
    issues.push("header_merge_crosses_into_data");
  }
  const samples = grid?.slice(headerRowCount).filter(row =>
    row.filter(cell => cell?.isOrigin).length >= (grid[0].length === 1 ? 1 : 2)).slice(0, 3) ?? [];
  const columns = (grid?.[0] ?? []).map((_, column) => {
    const labels: string[] = [], mergeKeys: string[] = [];
    for (let row = 0; row < headerRowCount; row++) {
      const cell = grid![row][column];
      const key = cell ? `${cell.sourceRowNumber}:${cell.sourceColumnNumber}` : `missing:${row}:${column}`;
      if (mergeKeys.at(-1) !== key) { labels.push(cell?.text ?? ""); mergeKeys.push(key); }
    }
    return { columnNumber: column + 1, labels, mergeKeys,
      samples: samples.map(row => row[column]?.text ?? null) };
  });
  return { headerRowCount, columns, issues, warnings };
}

export interface TableCellEdit {
  expectedDraftHash: string;
  tableId: string;
  rowNumber: number;
  columnNumber: number;
  text: string;
}

function inspect(unit: ReviewableUnit, draftContent: string) {
  // A draft is separate from the immutable extraction/review baseline.
  if (contentHash(unit.content) !== unit.sourceContentHash) {
    throw new Error("Review baseline changed.");
  }
  if (unit.contentFormat !== "html" && unit.contentFormat !== "markdown") {
    throw new Error("Cell review requires HTML tables; this format needs separate review.");
  }

  const fragments: Array<{ text: string; offset: number }> = [];
  if (unit.contentFormat === "html") {
    fragments.push({ text: draftContent, offset: 0 });
  } else {
    // Do not treat HTML examples inside fenced/inline code as document tables.
    // Marked normalizes line endings. Map its offsets back to the original
    // draft so an edit preserves CRLF and all source outside the selected cell.
    const removedAt: number[] = [];
    const normalized = draftContent.replace(/\r\n?/g, (match, position: number) => {
      if (match.length === 2) removedAt.push(position - removedAt.length);
      return "\n";
    });
    const originalOffset = (position: number) => {
      let low = 0;
      let high = removedAt.length;
      while (low < high) {
        const middle = Math.floor((low + high) / 2);
        if (removedAt[middle] < position) low = middle + 1;
        else high = middle;
      }
      return position + low;
    };
    let offset = 0;
    for (const token of markdown.lexer(normalized)) {
      const start = normalized.indexOf(token.raw, offset);
      if (start < 0) throw new Error("Cannot locate Markdown source safely.");
      if (token.type === "html") {
        const sourceStart = originalOffset(start);
        fragments.push({
          text: draftContent.slice(sourceStart, originalOffset(start + token.raw.length)),
          offset: sourceStart,
        });
      }
      offset = start + token.raw.length;
    }
  }

  const tables: Array<{
    table: ReviewTable;
    ranges: Map<string, { start: number; end: number }>;
    sourceRange: { start: number; end: number } | null;
  }> = [];

  for (const fragment of fragments) {
    const $ = load(fragment.text, { sourceCodeLocationInfo: true }, false);
    const roots = $("table").filter((_, node) => $(node).parents("table").length === 0);
    roots.each((_, node) => {
      const root = $(node);
      const issues: string[] = [];
      const ranges = new Map<string, { start: number; end: number }>();
      let sourceRange: { start: number; end: number } | null = null;
      const dir = root.attr("dir") ?? root.parents("[dir]").first().attr("dir");
      const table: ReviewTable = {
        tableId: `${unit.unitId}:table-${tables.length + 1}`,
        reference: { ...unit.reference },
        caption: root.children("caption").text().trim(),
        direction: dir === "rtl" || dir === "ltr" ? dir : "auto",
        grid: null,
        issues,
        editable: false,
      };

      try {
        const location = node.sourceCodeLocation;
        if (!location?.startTag || !location.endTag) {
          throw new Error("Explicit table boundaries are required.");
        }
        sourceRange = {
          start: fragment.offset + location.startOffset,
          end: fragment.offset + location.endOffset,
        };
        const html = fragment.text.slice(location.startOffset, location.endOffset);
        table.grid = expandAnalyticsTable(tableToData(html));
        if (table.grid.some(row => row.some(cell => cell === null))) {
          issues.push("uncovered_cell");
        }

        const rows = root.find("tr").filter((_, row) => $(row).closest("table").get(0) === node);
        if (rows.length !== table.grid.length) throw new Error("Ambiguous table rows.");
        rows.each((rowIndex, row) => {
          for (const origin of table.grid![rowIndex].filter(cell => cell?.isOrigin)) {
            for (let next = rowIndex; next < rowIndex + origin!.rowSpan; next++) {
              if (rows.get(next)?.parent !== row.parent) throw new Error("Merged cells cannot cross row groups.");
            }
          }
          const cells = $(row).children("th,td").toArray();
          const origins = table.grid![rowIndex].flatMap((cell, column) =>
            cell?.isOrigin ? [{ cell, column }] : [],
          );
          if (cells.length !== origins.length) throw new Error("Ambiguous table cells.");
          cells.forEach((cell, index) => {
            const source = cell.sourceCodeLocation;
            if (!source?.startTag || !source.endTag) {
              throw new Error("Explicit cell boundaries are required.");
            }
            ranges.set(`${rowIndex + 1}:${origins[index].column + 1}`, {
              start: fragment.offset + source.startTag.endOffset,
              end: fragment.offset + source.endTag.startOffset,
            });
          });
        });
      } catch {
        issues.push("unsupported_structure");
      }

      // Gaps elsewhere do not make a known origin cell's source range ambiguous.
      // Missing positions still need explicit repair before approval.
      table.editable = unit.reviewStatus === "pending_review" && issues.every(issue => issue === "uncovered_cell");
      tables.push({ table, ranges, sourceRange });
    });
  }
  return tables;
}

/** Use the same parsed boundaries for single-table reset and surrounding text. */
export function reviewTableRanges(unit: ReviewableUnit, draft: string) {
  return inspect(unit, draft).map(({ table, sourceRange }) => ({ tableId: table.tableId, sourceRange }));
}

/** Read a grid without modifying baseline content, draft content or suggestions. */
export function readReviewTables(unit: ReviewableUnit, draftContent = unit.content) {
  return {
    draftHash: contentHash(draftContent),
    tables: inspect(unit, draftContent).map(item => ({ ...item.table, headerReview: describeHeaders(item.table.grid) })),
  };
}

/** Return a new draft, changing only the selected origin cell's inner source. */
export function editReviewTableCell(
  unit: ReviewableUnit,
  draftContent: string,
  edit: TableCellEdit,
): string {
  if (edit.expectedDraftHash !== contentHash(draftContent)) {
    throw new Error("Draft changed; reload the table before editing.");
  }
  if (!Number.isSafeInteger(edit.rowNumber) || edit.rowNumber < 1 ||
      !Number.isSafeInteger(edit.columnNumber) || edit.columnNumber < 1 ||
      typeof edit.text !== "string") {
    throw new Error("Invalid cell edit.");
  }
  const selected = inspect(unit, draftContent).find(item => item.table.tableId === edit.tableId);
  if (!selected) throw new Error("Unknown review table.");
  if (!selected.table.editable) throw new Error("Table requires structural review before editing.");
  const range = selected.ranges.get(`${edit.rowNumber}:${edit.columnNumber}`);
  if (!range) throw new Error("Select an origin cell, not a covered or missing cell.");

  const escaped = edit.text.replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replace(/\r\n?|\n/g, "<br>");
  return draftContent.slice(0, range.start) + escaped + draftContent.slice(range.end);
}

const coordinate = z.number().int().positive().max(100000);
const structuralOperation = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("replace_headers"), headerRowCount: coordinate.max(20),
    columns: z.array(z.array(z.string()).min(1).max(20)).min(1).max(1000) }).strict(),
  z.object({ kind: z.literal("insert_row"), rowNumber: coordinate, isHeader: z.boolean().default(false) }).strict(),
  z.object({ kind: z.literal("delete_row"), rowNumber: coordinate }).strict(),
  z.object({ kind: z.literal("insert_column"), columnNumber: coordinate, isHeader: z.boolean().default(false) }).strict(),
  z.object({ kind: z.literal("delete_column"), columnNumber: coordinate }).strict(),
  z.object({ kind: z.literal("merge"), rowNumber: coordinate, columnNumber: coordinate,
    endRowNumber: coordinate, endColumnNumber: coordinate, text: z.string() }).strict(),
  z.object({ kind: z.literal("split"), rowNumber: coordinate, columnNumber: coordinate }).strict(),
  z.object({ kind: z.literal("set_header"), rowNumber: coordinate, columnNumber: coordinate, isHeader: z.boolean() }).strict(),
  z.object({ kind: z.literal("fill_cell"), rowNumber: coordinate, columnNumber: coordinate,
    text: z.string(), isHeader: z.boolean().default(false) }).strict(),
]);

const structureEditSchema = z.object({
  expectedDraftHash: z.string(), tableId: z.string(), operation: structuralOperation,
}).strict();

export type TableStructureEdit = z.input<typeof structureEditSchema>;

/** Structural edits may rewrite the chosen table, never other tables or page text. */
export function editReviewTableStructure(
  unit: ReviewableUnit,
  draftContent: string,
  value: TableStructureEdit,
): string {
  const edit = structureEditSchema.parse(value);
  if (edit.expectedDraftHash !== contentHash(draftContent)) throw new Error("Draft changed; reload the table.");
  if (unit.reviewStatus !== "pending_review") throw new Error("Only pending review drafts can be edited.");
  const selected = inspect(unit, draftContent).find(item => item.table.tableId === edit.tableId);
  if (!selected?.sourceRange || !selected.table.grid ||
      selected.table.issues.some(issue => issue !== "uncovered_cell")) {
    throw new Error("Table structure cannot be edited safely; manual reconstruction is required.");
  }
  const { start, end } = selected.sourceRange;
  const $ = load(draftContent.slice(start, end), { sourceCodeLocationInfo: true }, false);
  const root = $("table").first();
  let rows = root.find("tr").filter((_, row) => $(row).closest("table").get(0) === root.get(0)).toArray();
  let height = selected.table.grid.length;
  let width = selected.table.grid[0].length;
  const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;").replace(/\r\n?|\n/g, "<br>");
  if (edit.operation.kind === "replace_headers") {
    const op = edit.operation;
    const description = describeHeaders(selected.table.grid);
    if (description.issues.length || op.headerRowCount !== description.headerRowCount || op.columns.length !== width ||
        op.columns.some(path => path.length > op.headerRowCount)) {
      throw new Error("Header layout does not match the identified header rows and data columns.");
    }
    if (description.columns.some((column, index) => column.mergeKeys.some(key => key.startsWith("missing:")) &&
        op.columns[index].some(label => !label.trim()))) {
      throw new Error("Missing headers need explicit labels or a leaf-only header; missing does not mean blank.");
    }
    if (!description.warnings.length && JSON.stringify(op.columns) === JSON.stringify(description.columns.map(column => column.labels))) return draftContent;
    if (root.find("[headers]").length) throw new Error("Explicit header references require advanced structural review.");
    const generated = Array.from({ length: op.headerRowCount }, () => "");
    for (let depth = 0; depth < op.headerRowCount; depth++) {
      for (let column = 0; column < width;) {
        const path = op.columns[column];
        if (depth >= path.length) { column++; continue; }
        let last = column + 1;
        while (last < width && path[depth] !== "" && op.columns[last].length > depth &&
            JSON.stringify(path.slice(0, depth + 1)) === JSON.stringify(op.columns[last].slice(0, depth + 1))) {
          const sameOriginalOrigin = description.columns[column].mergeKeys[depth] !== undefined &&
            description.columns[column].mergeKeys[depth] === description.columns[last].mergeKeys[depth];
          const unchangedGroupLabels = JSON.stringify(description.columns[column].labels.slice(0, depth + 1)) === JSON.stringify(path.slice(0, depth + 1)) &&
            JSON.stringify(description.columns[last].labels.slice(0, depth + 1)) === JSON.stringify(op.columns[last].slice(0, depth + 1));
          const bothGroups = depth < path.length - 1 && depth < op.columns[last].length - 1 &&
            (!unchangedGroupLabels || sameOriginalOrigin);
          const originalLeafMerge = depth === path.length - 1 && depth === op.columns[last].length - 1 &&
            description.columns[column].labels.length === depth + 1 && description.columns[last].labels.length === depth + 1 && sameOriginalOrigin;
          if (!bothGroups && !originalLeafMerge) break;
          last++;
        }
        const rowSpan = depth === path.length - 1 ? op.headerRowCount - depth : 1;
        const columnSpan = last - column;
        generated[depth] += `<th${rowSpan > 1 ? ` rowspan="${rowSpan}"` : ""}${columnSpan > 1 ? ` colspan="${columnSpan}"` : ""}>${escape(path[depth])}</th>`;
        column = last;
      }
    }
    const patches = rows.slice(0, op.headerRowCount).map((row, index) => {
      const location = row.sourceCodeLocation;
      if (!location?.startTag || !location.endTag) throw new Error("Explicit header row boundaries are required.");
      return { start: start + location.startTag.endOffset, end: start + location.endTag.startOffset, text: generated[index] };
    });
    let next = draftContent;
    for (const patch of patches.reverse()) next = next.slice(0, patch.start) + patch.text + next.slice(patch.end);
    const updated = inspect(unit, next).find(item => item.table.tableId === edit.tableId);
    if (!updated?.sourceRange || !updated.table.grid || updated.table.grid[0].length !== width ||
        updated.table.grid.length !== height || updated.table.issues.some(issue => issue !== "uncovered_cell")) throw new Error("Invalid repaired header layout.");
    if (updated.table.grid.slice(0, op.headerRowCount).some(row => row.some(cell => cell === null))) throw new Error("Header repair left missing header cells.");
    if (!updated.table.issues.length) validateReviewedTables({ unitId: unit.unitId, contentFormat: "html" }, next.slice(updated.sourceRange.start, updated.sourceRange.end));
    return next;
  }
  type Cell = { row: number; column: number; rowSpan: number; columnSpan: number;
    isHeader: boolean; html: string; attributes: Record<string, string> };
  let cells: Cell[] = [];
  rows.forEach((row, r) => {
    const origins = selected.table.grid![r].filter(cell => cell?.isOrigin);
    $(row).children("th,td").each((index, node) => {
      const origin = origins[index]!;
      cells.push({ row: r + 1, column: origin.sourceColumnNumber,
        rowSpan: origin.rowSpan, columnSpan: origin.columnSpan, isHeader: origin.isHeader,
        html: $(node).html() ?? "", attributes: { ...node.attribs } });
    });
  });
  const blank = (row: number, column: number, isHeader = false): Cell =>
    ({ row, column, rowSpan: 1, columnSpan: 1, isHeader, html: "", attributes: {} });
  const covers = (cell: Cell, row: number, column: number) =>
    cell.row <= row && row < cell.row + cell.rowSpan && cell.column <= column && column < cell.column + cell.columnSpan;
  const originAt = (row: number, column: number) => {
    const found = cells.find(cell => cell.row === row && cell.column === column);
    if (!found) throw new Error("Select the origin of a merged cell, not its covered area.");
    return found;
  };
  const within = (number: number, maximum: number) => {
    if (number < 1 || number > maximum) throw new Error("Position is outside this table.");
  };
  const size = (h: number, w: number) => {
    if (h < 1 || w < 1 || w > 1000 || h * w > 100000) throw new Error("Table size is outside supported bounds.");
  };
  const op = edit.operation;

  if (op.kind === "insert_row") {
    within(op.rowNumber, height + 1); size(height + 1, width);
    const nextRow = $("<tr></tr>");
    if (op.rowNumber <= height) $(rows[op.rowNumber - 1]).before(nextRow);
    else $(rows[height - 1]).after(nextRow);
    for (const cell of cells) {
      if (cell.row < op.rowNumber && cell.row + cell.rowSpan > op.rowNumber) cell.rowSpan++;
      else if (cell.row >= op.rowNumber) cell.row++;
    }
    for (let column = 1; column <= width; column++) {
      if (!cells.some(cell => covers(cell, op.rowNumber, column))) cells.push(blank(op.rowNumber, column, op.isHeader));
    }
    height++;
  } else if (op.kind === "delete_row") {
    within(op.rowNumber, height); size(height - 1, width);
    $(rows[op.rowNumber - 1]).remove();
    cells = cells.filter(cell => cell.row !== op.rowNumber || cell.rowSpan > 1);
    for (const cell of cells) {
      if (cell.row <= op.rowNumber && cell.row + cell.rowSpan > op.rowNumber) cell.rowSpan--;
      else if (cell.row > op.rowNumber) cell.row--;
    }
    height--;
  } else if (op.kind === "insert_column" || op.kind === "delete_column") {
    if (root.find("colgroup,col").length) throw new Error("Column definitions require separate review before changing columns.");
    const inserting = op.kind === "insert_column";
    within(op.columnNumber, width + (inserting ? 1 : 0)); size(height, width + (inserting ? 1 : -1));
    if (!inserting) cells = cells.filter(cell => cell.column !== op.columnNumber || cell.columnSpan > 1);
    for (const cell of cells) {
      if (inserting) {
        if (cell.column < op.columnNumber && cell.column + cell.columnSpan > op.columnNumber) cell.columnSpan++;
        else if (cell.column >= op.columnNumber) cell.column++;
      } else {
        if (cell.column <= op.columnNumber && cell.column + cell.columnSpan > op.columnNumber) cell.columnSpan--;
        else if (cell.column > op.columnNumber) cell.column--;
      }
    }
    if (inserting) {
      for (let row = 1; row <= height; row++) {
        if (!cells.some(cell => covers(cell, row, op.columnNumber))) cells.push(blank(row, op.columnNumber, op.isHeader));
      }
    }
    width += inserting ? 1 : -1;
  } else if (op.kind === "merge") {
    within(op.rowNumber, height); within(op.endRowNumber, height);
    within(op.columnNumber, width); within(op.endColumnNumber, width);
    if (op.endRowNumber < op.rowNumber || op.endColumnNumber < op.columnNumber) throw new Error("Invalid merge rectangle.");
    const anchor = originAt(op.rowNumber, op.columnNumber);
    const chosen = cells.filter(cell => cell.row <= op.endRowNumber && cell.row + cell.rowSpan > op.rowNumber &&
      cell.column <= op.endColumnNumber && cell.column + cell.columnSpan > op.columnNumber);
    if (chosen.some(cell => cell.row < op.rowNumber || cell.column < op.columnNumber ||
        cell.row + cell.rowSpan - 1 > op.endRowNumber || cell.column + cell.columnSpan - 1 > op.endColumnNumber)) {
      throw new Error("Split intersecting merged cells before merging this rectangle.");
    }
    for (let row = op.rowNumber; row <= op.endRowNumber; row++) {
      if (rows[row - 1].parent !== rows[op.rowNumber - 1].parent) throw new Error("Merge cannot cross table row groups.");
      for (let column = op.columnNumber; column <= op.endColumnNumber; column++) {
        if (!chosen.some(cell => covers(cell, row, column))) throw new Error("Repair missing cells before merging.");
      }
    }
    cells = cells.filter(cell => !chosen.includes(cell));
    cells.push({ ...anchor, rowSpan: op.endRowNumber - op.rowNumber + 1,
      columnSpan: op.endColumnNumber - op.columnNumber + 1, html: escape(op.text) });
  } else if (op.kind === "split") {
    const anchor = originAt(op.rowNumber, op.columnNumber);
    const { rowSpan, columnSpan } = anchor;
    anchor.rowSpan = 1; anchor.columnSpan = 1;
    for (let row = anchor.row; row < anchor.row + rowSpan; row++) {
      for (let column = anchor.column; column < anchor.column + columnSpan; column++) {
        if (row !== anchor.row || column !== anchor.column) cells.push(blank(row, column, anchor.isHeader));
      }
    }
  } else if (op.kind === "set_header") {
    const cell = originAt(op.rowNumber, op.columnNumber);
    cell.isHeader = op.isHeader;
    if (!op.isHeader) delete cell.attributes.scope;
  } else {
    within(op.rowNumber, height); within(op.columnNumber, width);
    if (cells.some(cell => covers(cell, op.rowNumber, op.columnNumber))) throw new Error("This position already has a cell.");
    cells.push({ ...blank(op.rowNumber, op.columnNumber, op.isHeader), html: escape(op.text) });
  }

  rows = root.find("tr").filter((_, row) => $(row).closest("table").get(0) === root.get(0)).toArray();
  rows.forEach((row, r) => {
    $(row).children("th,td").remove();
    cells.filter(cell => cell.row === r + 1).sort((a, b) => a.column - b.column).forEach(cell => {
      const element = $(cell.isHeader ? "<th></th>" : "<td></td>");
      for (const [name, value] of Object.entries(cell.attributes)) {
        if (name !== "rowspan" && name !== "colspan") element.attr(name, value);
      }
      if (cell.rowSpan > 1) element.attr("rowspan", String(cell.rowSpan));
      if (cell.columnSpan > 1) element.attr("colspan", String(cell.columnSpan));
      element.html(cell.html); $(row).append(element);
    });
  });
  const replacement = $.html(root);
  const next = draftContent.slice(0, start) + replacement + draftContent.slice(end);
  const checked = inspect(unit, next).find(item => item.table.tableId === edit.tableId);
  if (!checked?.table.grid || checked.table.issues.some(issue => issue !== "uncovered_cell")) {
    throw new Error("The operation produced an invalid table.");
  }
  const actualOrigins = checked.table.grid.flatMap(row => row.filter(cell => cell?.isOrigin));
  if (actualOrigins.length !== cells.length || cells.some(cell => !actualOrigins.some(actual =>
    actual?.sourceRowNumber === cell.row && actual.sourceColumnNumber === cell.column &&
    actual.rowSpan === cell.rowSpan && actual.columnSpan === cell.columnSpan && actual.isHeader === cell.isHeader))) {
    throw new Error("The intended positions cannot be represented safely; repair earlier missing cells first.");
  }
  // Missing-cell repair may need several explicit edits; approval remains blocked.
  if (!checked.table.issues.length) validateReviewedTables({ unitId: unit.unitId, contentFormat: "html" }, replacement);
  return next;
}
