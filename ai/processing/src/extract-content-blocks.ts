import { Marked } from "marked";
import { load, type CheerioAPI } from "cheerio";
import { z } from "zod";
import type { AcceptedUnit } from "./accept-document.js";
import { contentHash } from "./reviewable-document.js";

export interface ContentBlock {
  kind: "text" | "table" | "worksheet_row" | "csv_row";
  text: string;
  headingLevel?: number;
  tableIndex: number | null;
  rowNumbers: number[];
  cellAddresses: string[];
}

const markdownParser = new Marked({
  gfm: true,
  async: false,
});

function rootNodes($: CheerioAPI) {
  return $.root().contents().toArray();
}

type HtmlNode = ReturnType<typeof rootNodes>[number];

export const sheetSchema = z.object({
  sheetNumber: z.number().int().positive(),
  sheetName: z.string(),
  rows: z.array(
    z.object({
      rowNumber: z.number().int().positive(),
      cells: z.array(
        z.object({
          address: z.string().regex(/^[A-Z]+[1-9]\d*$/),
          text: z.string(),
          formula: z.string().nullable().optional(),
          mergeMaster: z.string().nullable().optional(),
        }),
      ),
    }),
  ),
});

function htmlBlocks(html: string): ContentBlock[] {
  const $ = load(html, {}, false);

  // Parse content as data; this is not an HTML sanitizer for a UI.
  $("script, style, template, noscript").remove();
  $("br").replaceWith("\n");

  const blocks: ContentBlock[] = [];
  let tableIndex = 0;

  const paragraphTags = new Set([
    "p", "h1", "h2", "h3", "h4", "h5", "h6",
    "pre", "li", "blockquote", "dt", "dd",
  ]);

  function addText(text: string, headingLevel?: number): void {
    const cleaned = text.trim();

    if (cleaned) {
      blocks.push({
        kind: "text",
        text: cleaned,
        ...(headingLevel ? { headingLevel } : {}),
        tableIndex: null,
        rowNumbers: [],
        cellAddresses: [],
      });
    }
  }

  function visit(nodes: HtmlNode[]): void {
    let inlineText = "";

    function flush(): void {
      addText(inlineText);
      inlineText = "";
    }

    for (const node of nodes) {
      if (node.type === "text") {
        inlineText += node.data;
        continue;
      }

      if (!("tagName" in node)) {
        continue;
      }

      const element = $(node);
      const tag = node.tagName.toLowerCase();

      if (tag === "table") {
        flush();

        // Keep the complete structure, including merged and nested cells.
        const text = $.html(node).trim();

        if (element.text().trim()) {
          blocks.push({
            kind: "table",
            text,
            tableIndex: tableIndex++,
            rowNumbers: [],
            cellAddresses: [],
          });
        }

        continue;
      }

      if (
        paragraphTags.has(tag) &&
        element.find("table").length === 0
      ) {
        flush();
        addText(element.text(), /^h[1-6]$/.test(tag) ? Number(tag[1]) : undefined);
        continue;
      }

      const hasBlockChildren = element.find(
        "p, div, section, article, table, ul, ol, blockquote, pre, h1, h2, h3, h4, h5, h6",
      ).length > 0;

      if (
        hasBlockChildren ||
        ["div", "section", "article", "ul", "ol", "main"].includes(tag)
      ) {
        flush();
        visit(element.contents().toArray());
      } else {
        inlineText += element.text();
      }
    }

    flush();
  }

  visit(rootNodes($));
  return blocks;
}

function worksheetBlocks(unit: AcceptedUnit): ContentBlock[] {
  if (unit.reference.kind !== "worksheet" && unit.reference.kind !== "csv_table") {
    throw new Error("Worksheet content requires a worksheet reference.");
  }

  const sheet = sheetSchema.parse(JSON.parse(unit.content));

  if (
    sheet.sheetNumber !== (unit.reference.kind === "worksheet" ? unit.reference.sheetNumber : 1) ||
    sheet.sheetName !== (unit.reference.kind === "worksheet" ? unit.reference.sheetName : unit.reference.tableName)
  ) {
    throw new Error("Worksheet content does not match its source.");
  }

  const blocks: ContentBlock[] = [];

  for (const row of sheet.rows) {
    const cells = row.cells.filter(
      (cell) => cell.text.trim() || cell.formula?.trim(),
    );

    if (cells.length === 0) {
      continue;
    }

    const lines = cells.map((cell) => {
      const value = JSON.stringify(cell.text);
      const formula = cell.formula
        ? `; formula=${JSON.stringify(cell.formula)}`
        : "";
      const merge = cell.mergeMaster &&
        cell.mergeMaster !== cell.address
        ? `; mergedWith=${cell.mergeMaster}`
        : "";

      return `${cell.address}: ${value}${formula}${merge}`;
    });

    blocks.push({
      kind: unit.reference.kind === "csv_table" ? "csv_row" : "worksheet_row",
      text: [
        `${unit.reference.kind === "csv_table" ? "CSV table" : "Worksheet"}: ${sheet.sheetName}`,
        `${unit.reference.kind === "csv_table" ? "Record" : "Row"}: ${row.rowNumber}`,
        ...lines,
      ].join("\n"),
      tableIndex: null,
      rowNumbers: [row.rowNumber],
      cellAddresses: cells.map((cell) => cell.address),
    });
  }

  return blocks;
}
export function extractContentBlocks(
  unit: AcceptedUnit,
): ContentBlock[] {
  if (contentHash(unit.content) !== unit.acceptedContentHash) {
    throw new Error(`Accepted content changed: ${unit.unitId}`);
  }

  switch (unit.contentFormat) {
    case "plain_text":
      return unit.content.trim()
        ? [{
            kind: "text",
            text: unit.content,
            tableIndex: null,
            rowNumbers: [],
            cellAddresses: [],
          }]
        : [];

    case "markdown":
      return htmlBlocks(
        markdownParser.parse(unit.content, { async: false }),
      );

    case "html":
      return htmlBlocks(unit.content);

    case "structured_cells":
      return worksheetBlocks(unit);
  }

  throw new Error("Unsupported accepted content format.");
}
