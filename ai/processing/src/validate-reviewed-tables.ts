import { load } from "cheerio";
import { Marked } from "marked";
import { expandAnalyticsTable, inspectAnalyticsTables } from "./analytics-facts.js";
import { tableToData } from "./build-index-document.js";
import type { ReviewableUnit } from "./reviewable-document.js";

const markdown = new Marked({ gfm: true });

/** Validate the actual draft, not original OCR diagnostics or suggestions. */
export function validateReviewedTables(
  unit: Pick<ReviewableUnit, "unitId" | "contentFormat">,
  content: string,
): void {
  if (unit.contentFormat !== "html" && unit.contentFormat !== "markdown") return;

  let html = content;
  if (unit.contentFormat === "markdown") {
    markdown.walkTokens(markdown.lexer(content), token => {
      if (token.type === "table" && inspectAnalyticsTables(token.raw).length) {
        throw new Error(`Table review required in ${unit.unitId}: inconsistent Markdown columns.`);
      }
    });
    html = markdown.parse(content, { async: false });
  }
  const $ = load(html, { sourceCodeLocationInfo: true }, false);
  $("script, style, template, noscript").remove();
  const tables = $("table").toArray();
  if (tables.length > 500) throw new Error("Too many tables require separate review.");

  tables.forEach((node, index) => {
    try {
      if ($(node).parents("table").length > 20) throw new Error("Nested table limit exceeded.");
      const root = $(node);
      if (!node.sourceCodeLocation?.endTag) throw new Error("Explicit table boundaries are required.");
      const data = tableToData($.html(node));
      // Validate each nested table separately, without flattening it into its parent.
      const grid = expandAnalyticsTable({ ...data, rows: data.rows.map(row => {
        if (!Array.isArray(row)) throw new Error("Invalid table row.");
        return row.map(cell => ({ ...cell, nestedTables: [] }));
      }) });
      if (grid.some(row => row.some(cell => cell === null))) {
        throw new Error("Missing cells must be repaired; blanks must be explicit cells.");
      }
      const rows = root.find("tr").filter((_, row) => $(row).closest("table").get(0) === node).toArray();
      const headerIds = new Set<string>();
      const ids = new Set<string>();
      const ownCells = rows.flatMap(row => $(row).children("th,td").toArray());
      for (const cell of ownCells) {
        const id = $(cell).attr("id");
        if (id) {
          if (ids.has(id)) throw new Error("Duplicate cell IDs require review.");
          ids.add(id);
          if ($(cell).is("th")) headerIds.add(id);
        }
      }
      for (const cell of ownCells) {
        for (const id of ($(cell).attr("headers") ?? "").split(/\s+/).filter(Boolean)) {
          if (!headerIds.has(id)) throw new Error("Header references must point to existing header cells in this table.");
        }
      }
      rows.forEach((row, r) => {
        for (const cell of $(row).children("th,td").toArray()) {
          if (!cell.sourceCodeLocation?.endTag) throw new Error("Explicit cell boundaries are required.");
        }
        grid[r].forEach(cell => {
          if (!cell?.isOrigin) return;
          for (let next = r; next < r + cell.rowSpan; next++) {
            if (rows[next]?.parent !== row.parent) {
              throw new Error("Merged cells cannot cross table row groups.");
            }
          }
        });
      });
    } catch (error) {
      throw new Error(`Table review required in ${unit.unitId}, table ${index + 1}: ${error instanceof Error ? error.message : "invalid structure"}`);
    }
  });
}
