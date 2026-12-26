import { TABLE_PREFIX } from "./index-document-types.js";
import { load } from "cheerio";
import { parseAcceptedDocument } from "./accepted-document-schema.js";
import { extractContentBlocks } from "./extract-content-blocks.js";
import type { ContentReference } from "./reviewable-document.js";
import type {
  DocumentSection,
  IndexDocumentInput,
} from "./index-document-types.js";

export function describeLocation(reference: ContentReference): string {
  switch (reference.kind) {
    case "pdf_page":
      return `صفحة ${reference.pageNumber}`;

    case "image":
      return "الصورة الأصلية";

    case "document_body":
      return "جسم المستند";

    case "document_part": {
      const label = reference.partKind === "header"
        ? "ترويسة المستند"
        : "تذييل المستند";

      return `${label} — ${reference.sourcePart}`;
    }

    case "embedded_image":
      return [
        `صورة مضمنة ${reference.imageIndex}`,
        reference.sourcePart,
        `الجزء: ${reference.parentUnitId}`,
        `معرّف الصورة: ${reference.imageId}`,
      ].join(" — ");

    case "worksheet":
      return [
        `ورقة ${reference.sheetNumber}`,
        reference.sheetName,
      ].join(" — ");

    case "csv_table":
      return `جدول CSV — ${reference.tableName}`;
  }

  throw new Error("Unsupported content reference.");
}

export function tableToData(html: string) {
  const $ = load(html, {}, false);

  $("script, style, template, noscript").remove();
  $("br").replaceWith("\n");

  const root = $("table").first();

  if (root.length === 0) {
    throw new Error("Table content has no HTML table.");
  }

  function readTable(
    current: typeof root,
  ): { caption: string; rows: unknown[] } {
    const tableNode = current.get(0);

    if (!tableNode) {
      throw new Error("Invalid table structure.");
    }

    const rows = current
      .find("tr")
      .filter(
        (_, row) =>
          $(row).closest("table").get(0) === tableNode,
      )
      .toArray();

    return {
      caption: current.children("caption").text().trim(),
      rows: rows.map((row) =>
        $(row)
          .children("th, td")
          .toArray()
          .map((cellNode) => {
            const cell = $(cellNode);
            const ownContent = cell.clone();

            ownContent.find("table").remove();
            ownContent.find("p, div, li, pre, h1, h2, h3, h4, h5, h6")
              .append("\n");

            const nestedTables = cell
              .find("table")
              .filter(
                (_, nested) =>
                  $(nested).parents("table").first().get(0) ===
                  tableNode,
              )
              .toArray()
              .map((nested) => readTable($(nested)));

            return {
              text: ownContent.text().trim(),
              isHeader: cell.is("th"),
              rowSpan: cell.attr("rowspan") ?? "1",
              columnSpan: cell.attr("colspan") ?? "1",
              nestedTables,
            };
          }),
      ),
    };
  }

  return readTable(root);
}

function tableToText(html: string): string {
  return [
    TABLE_PREFIX,
    JSON.stringify(tableToData(html)),
  ].join("\n");
}

export function buildIndexDocumentInput(
  value: unknown,
): IndexDocumentInput {
  const document = parseAcceptedDocument(value);
  const sections: DocumentSection[] = [];

  for (const unit of document.units) {
    const blocks = extractContentBlocks(unit);

    const text = blocks
      .map((block) => {
        if (block.kind === "table") return tableToText(block.text);
        // Retain explicit section boundaries for indexing without changing analytics text.
        return block.headingLevel ? "#".repeat(block.headingLevel) + " " + block.text : block.text;
      })
      .join("\n\n")
      .trim();

    if (!text) {
      continue;
    }

    sections.push({
      text,
      location: describeLocation(unit.reference),
    });
  }

  if (sections.length === 0) {
    throw new Error(
      "Accepted document contains no indexable text.",
    );
  }

  return {
    documentId: document.documentId,
    fileName: document.source.fileName,
    sections,
  };
}
