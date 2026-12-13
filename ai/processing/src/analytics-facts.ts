import { Marked } from "marked";
import { parseAcceptedDocument } from "./accepted-document-schema.js";
import {
  extractContentBlocks,
  sheetSchema,
} from "./extract-content-blocks.js";
import { tableToData } from "./build-index-document.js";
import {
  contentHash,
  type ContentReference,
} from "./reviewable-document.js";
import { z } from "zod";

const markdownParser = new Marked({ gfm: true });

function countColumns(line: string): number {
  return line
    .trim()
    .replace(/\\./g, "x")
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|").length;
}

export function inspectAnalyticsTables(markdown: string) {
  const issues: Array<{
    tableNumber: number;
    markdownRow: number;
    expectedColumns: number;
    actualColumns: number;
  }> = [];

  let tableNumber = 0;

  for (const token of markdownParser.lexer(markdown)) {
    if (token.type !== "table") continue;

    tableNumber += 1;

    const lines = token.raw.trim().split(/\r?\n/);
    const expectedColumns = countColumns(lines[0]!);

    // Row 1 is the header; row 2 is the Markdown separator.
    for (let index = 2; index < lines.length; index += 1) {
      const actualColumns = countColumns(lines[index]!);

      if (actualColumns !== expectedColumns) {
        issues.push({
          tableNumber,
          markdownRow: index + 1,
          expectedColumns,
          actualColumns,
        });
      }
    }
  }

  return issues;
}
const analyticsRowSchema = z.array(
  z.object({ text: z.string() }),
);
const analyticsSpanSchema = z.string()
  .regex(/^[1-9]\d*$/)
  .transform(Number)
  .pipe(z.number().int().min(1).max(1000));

const analyticsGridCellSchema = analyticsRowSchema.element.extend({
  isHeader: z.boolean(),
  rowSpan: analyticsSpanSchema,
  columnSpan: analyticsSpanSchema,
  nestedTables: z.array(z.unknown()).length(0),
});

export type AnalyticsGridCell =
  z.infer<typeof analyticsGridCellSchema> & {
    sourceRowNumber: number;
    sourceColumnNumber: number;
    isOrigin: boolean;
  };

export function expandAnalyticsTable(
  data: ReturnType<typeof tableToData>,
): Array<Array<AnalyticsGridCell | null>> {
  const rows = z.array(z.array(analyticsGridCellSchema)).parse(data.rows);

  if (!rows.length || rows.length > 100000) {
    throw new Error("Unsupported table size.");
  }

  const grid: Array<Array<AnalyticsGridCell | undefined>> =
    rows.map(() => []);

  let width = 0;

  rows.forEach((row, rowIndex) => {
    let column = 0;

    row.forEach(cell => {
      while (grid[rowIndex][column]) column += 1;

      // Capture the logical grid position after skipping merged coverage.
      const originColumn = column;
      const end = originColumn + cell.columnSpan;
      width = Math.max(width, end);

      if (
        rowIndex + cell.rowSpan > rows.length ||
        width > 1000 ||
        width * rows.length > 100000
      ) {
        throw new Error("Table spans exceed supported bounds.");
      }

      for (let r = rowIndex; r < rowIndex + cell.rowSpan; r += 1) {
        for (let c = originColumn; c < end; c += 1) {
          if (grid[r][c]) {
            throw new Error("Overlapping table cells require review.");
          }

          grid[r][c] = {
            ...cell,
            sourceRowNumber: rowIndex + 1,
            sourceColumnNumber: originColumn + 1,
            isOrigin: r === rowIndex && c === originColumn,
          };
        }
      }

      column = end;
    });
  });

  if (!width) throw new Error("Table contains no cells.");

  return grid.map(row =>
    Array.from({ length: width }, (_, column) => row[column] ?? null),
  );
}

export function inspectOcrTableStructure(
  html: string,
  pageNumber: number,
  tableId: string,
) {
  const issues: Array<{
    code: "uncovered_cell" | "unsupported_structure";
    pageNumber: number;
    tableId: string;
    row: number | null;
    column: number | null;
  }> = [];

  try {
    const grid = expandAnalyticsTable(tableToData(html));

    grid.forEach((row, rowIndex) => {
      row.forEach((cell, columnIndex) => {
        if (cell === null) {
          issues.push({
            code: "uncovered_cell",
            pageNumber,
            tableId,
            row: rowIndex + 1,
            column: columnIndex + 1,
          });
        }
      });
    });
  } catch {
    issues.push({
      code: "unsupported_structure",
      pageNumber,
      tableId,
      row: null,
      column: null,
    });
  }

  return {
    status: "unverified" as const,
    issues,
  };
}

export function matchNativeTable(
  html: string,
  candidates: readonly {
    tableId: string;
    rows: readonly {
      items: readonly { text: string }[];
    }[];
  }[],
) {
  const normalize = (text: string) =>
    text.normalize("NFKC").replace(/\s+/gu, " ").trim();

  const isAnchor = (text: string) =>
    text.length > 0 && /\p{L}/u.test(text);

  let anchors: Set<string>;
  try {
    const grid = expandAnalyticsTable(tableToData(html));
    anchors = new Set(
      grid.flatMap(row =>
        row.flatMap(cell => {
          if (!cell?.isOrigin) return [];
          const text = normalize(cell.text);
          return isAnchor(text) ? [text] : [];
        }),
      ),
    );
  } catch {
    return null;
  }

  const matches = candidates.filter(candidate => {
    const nativeAnchors = new Set(
      candidate.rows.flatMap(row =>
        row.items
          .map(item => normalize(item.text))
          .filter(isAnchor),
      ),
    );
    let shared = 0;
    for (const anchor of anchors) {
      if (nativeAnchors.has(anchor)) shared += 1;
    }
    return shared >= 2;
  });

  return matches.length === 1 ? matches[0]!.tableId : null;
}

export function compareOcrTableWithNative(
  html: string,
  pageNumber: number,
  tableId: string,
  nativeRows: readonly { items: readonly { text: string }[] }[],
) {
  const result = inspectOcrTableStructure(html, pageNumber, tableId);
  const issues: Array<{ code: string; pageNumber: number; tableId: string; row: number | null; column: number | null }> = [...result.issues];
  if (issues.some(issue => issue.code === "unsupported_structure")) {
    return { status: "unverified" as const, issues };
  }

  const grid = expandAnalyticsTable(tableToData(html));
  const normalize = (text: string) => text.normalize("NFKC").replace(/\s+/gu, " ").trim();
  const isNumber = (text: string) => /^[+−-]?\p{Nd}+(?:[.,٬٫]\p{Nd}+)*[%٪]?$/u.test(normalize(text));
  const native = nativeRows.map(row => row.items.map(item => normalize(item.text)));
  const ocr = grid.map(row => row.filter(cell => cell?.isOrigin).map(cell => normalize(cell!.text)));
  const numericRows = (rows: string[][]) => rows.filter(row => row.filter(isNumber).length >= 2);
  const nativeNumeric = numericRows(native);
  const ocrNumeric = numericRows(ocr);
  const add = (code: string, row: number | null, column: number | null = null) => issues.push({ code, pageNumber, tableId, row, column });

  if (!nativeNumeric.length || !ocrNumeric.length || nativeNumeric.length !== ocrNumeric.length) {
    add("unmatched_numeric_rows", null);
  } else {
    for (let i = 0; i < nativeNumeric.length; i++) {
      const nativeRow = nativeNumeric[i];
      const ocrRow = ocrNumeric[i];
      const sourceRow = ocr.indexOf(ocrRow) + 1;
      const nativeValues = nativeRow.filter(isNumber);
      const ocrValues = ocrRow.filter(isNumber);
      if (nativeValues.length !== ocrValues.length) {
        add("numeric_count_mismatch", sourceRow);
      } else if (JSON.stringify(nativeValues) !== JSON.stringify(ocrValues) && JSON.stringify([...nativeValues].reverse()) !== JSON.stringify(ocrValues)) {
        add("numeric_sequence_mismatch", sourceRow);
      }
      const nativeLabels = nativeRow.filter(value => /\p{L}/u.test(value));
      const ocrLabels = ocrRow.filter(value => /\p{L}/u.test(value));
      if (nativeLabels.length && ocrLabels.length && !nativeLabels.some(value => ocrLabels.includes(value))) {
        add("row_label_mismatch", sourceRow);
      } else if (nativeLabels.length && !ocrLabels.length) {
        add("missing_row_context", sourceRow);
      }
    }
  }

  if (grid.some(row => row.some(cell => cell && (cell.rowSpan > 1 || cell.columnSpan > 1)))) {
    add("merged_headers_unverified", null);
  }
  // A simple, unmerged table can be verified only if every row matches in one direction.
  const simpleHeader = grid[0].every(cell => cell?.isHeader) &&
    grid.slice(1).every(row => row.every(cell => cell && !cell.isHeader));
  const exact = simpleHeader && native.length === ocr.length && native.length > 1 &&
    [false, true].some(reverse => native.every((row, index) =>
      JSON.stringify(reverse ? [...row].reverse() : row) === JSON.stringify(ocr[index]),
    ));
  const invalid = issues.some(issue => ["numeric_count_mismatch", "numeric_sequence_mismatch", "row_label_mismatch"].includes(issue.code));
  return { status: invalid ? "invalid" as const : exact && !issues.length ? "verified" as const : "unverified" as const, issues };
}

export interface GeneralAnalyticsTable {
  tableId: string;
  unitId: string;
  reference: ContentReference;
  acceptedContentHash: string;
  format: "html" | "structured_cells";
  data: unknown;
  grid: ReturnType<typeof expandAnalyticsTable> | null;
  issues: string[];
  reviewStatus: "pending_review";
}

export function buildGeneralAnalyticsDraft(value: unknown) {
  const document = parseAcceptedDocument(value);

  const tables: GeneralAnalyticsTable[] = [];

  const blockedUnits: Array<{
    unitId: string;
    reference: ContentReference;
    acceptedContentHash: string;
    reason: string;
    rawContent: string;
  }> = [];

  for (const unit of document.units) {
    if (contentHash(unit.content) !== unit.acceptedContentHash) {
      throw new Error("Accepted content changed: " + unit.unitId);
    }

    const source = {
      unitId: unit.unitId,
      reference: unit.reference,
      acceptedContentHash: unit.acceptedContentHash,
    };

    const blockUnit = (reason: string) => {
      blockedUnits.push({
        ...source,
        reason,
        rawContent: unit.content,
      });
    };

    // Excel and CSV already contain structured cells.
    if (unit.contentFormat === "structured_cells") {
      extractContentBlocks(unit);

      tables.push({
        ...source,
        tableId: unit.unitId + ":table-1",
        format: "structured_cells",
        data: JSON.parse(unit.content),
        grid: null,
        issues: [],
        reviewStatus: "pending_review",
      });

      continue;
    }

    // Plain PDF text does not provide reliable table structure.
    if (unit.contentFormat === "plain_text") {
      blockUnit("table_structure_unavailable");
      continue;
    }

    // Check Markdown before conversion can discard extra cells.
    if (
      unit.contentFormat === "markdown" &&
      inspectAnalyticsTables(unit.content).length > 0
    ) {
      blockUnit("inconsistent_table_columns");
      continue;
    }

    let found = false;

    for (const block of extractContentBlocks(unit)) {
      if (block.kind !== "table" || block.tableIndex === null) {
        continue;
      }

      found = true;

      const data = tableToData(block.text);
      let grid: ReturnType<typeof expandAnalyticsTable> | null = null;
      const issues: string[] = [];

      try {
        grid = expandAnalyticsTable(data);
      } catch (error) {
        issues.push(
          error instanceof Error
            ? error.message.slice(0, 500)
            : "table_grid_requires_review",
        );
      }

      tables.push({
        ...source,
        tableId: unit.unitId + ":table-" + (block.tableIndex + 1),
        format: "html",
        data,
        grid,
        issues,
        reviewStatus: "pending_review",
      });
    }

    if (!found) {
      blockUnit("no_structured_table_detected");
    }
  }

  return {
    schemaVersion: 1,
    documentId: document.documentId,
    fileName: document.source.fileName,
    fileKind: document.fileKind,
    sourceSha256: document.source.sha256,
    sourceCoverage: document.coverage,
    academicYear: null,
    snapshotDate: null,
    reviewStatus: "pending_review",
    coverage:
      blockedUnits.length || tables.some(table => table.issues.length)
        ? "partial"
        : "not_verified",
    tables,
    blockedUnits,
  };
}
const analyticsHeaderSheetSchema = sheetSchema.extend({
  rows: z.array(
    sheetSchema.shape.rows.element.extend({
      cells: z.array(
        sheetSchema.shape.rows.element.shape.cells.element.extend({
          columnNumber: z.number().int().positive(),
        }),
      ),
    }),
  ),
});

export interface GeneralHeaderColumn {
  columnNumber: number;
  labels: Array<{
    text: string;
    source: {
      rowNumber: number;
      columnNumber: number;
      cellAddress: string | null;
    };
  }>;
}

export function readGeneralHeaders(
  table: GeneralAnalyticsTable,
  rowNumbers: readonly number[],
) {
  const headerRows = z.array(z.number().int().positive())
    .max(1000)
    .parse(rowNumbers)
    .sort((a, b) => a - b);

  if (new Set(headerRows).size !== headerRows.length) {
    throw new Error("Duplicate header rows.");
  }

  const columns = new Map<number, GeneralHeaderColumn>();
  const seen = new Set<string>();

  const ensureColumn = (columnNumber: number) => {
    if (!columns.has(columnNumber)) {
      columns.set(columnNumber, { columnNumber, labels: [] });
    }

    return columns.get(columnNumber)!;
  };

  const addLabel = (
    columnNumber: number,
    text: string,
    source: GeneralHeaderColumn["labels"][number]["source"],
  ) => {
    if (!text.trim()) return;

    const key = JSON.stringify([columnNumber, source]);
    if (seen.has(key)) return;

    seen.add(key);
    ensureColumn(columnNumber).labels.push({
      text: text.trim(),
      source,
    });
  };

  if (table.format === "structured_cells") {
    const sheet = analyticsHeaderSheetSchema.parse(table.data);

    for (const row of sheet.rows) {
      for (const cell of row.cells) {
        ensureColumn(cell.columnNumber);
      }
    }

    const selectedRows = headerRows.map(rowNumber => {
      const row = sheet.rows.find(item => item.rowNumber === rowNumber);
      if (!row) throw new Error("Header row was not found.");
      return row;
    });

    const origins = new Map(
      selectedRows.flatMap(row =>
        row.cells.map(cell =>
          [cell.address, { rowNumber: row.rowNumber, cell }] as const,
        ),
      ),
    );

    for (const row of selectedRows) {
      for (const cell of row.cells) {
        const origin = origins.get(cell.mergeMaster || cell.address);

        if (!origin) {
          throw new Error(
            "Include the merge origin in the selected header rows.",
          );
        }

        addLabel(cell.columnNumber, origin.cell.text, {
          rowNumber: origin.rowNumber,
          columnNumber: origin.cell.columnNumber,
          cellAddress: origin.cell.address,
        });
      }
    }
  } else {
    const grid = table.grid;
    if (!grid) throw new Error("Table grid requires review.");

    grid[0]?.forEach((_, column) => ensureColumn(column + 1));

    for (const rowNumber of headerRows) {
      const row = grid[rowNumber - 1];
      if (!row) throw new Error("Header row was not found.");

      row.forEach((cell, column) => {
        if (!cell) return;

        addLabel(column + 1, cell.text, {
          rowNumber: cell.sourceRowNumber,
          columnNumber: cell.sourceColumnNumber,
          cellAddress: null,
        });
      });
    }
  }

  const result = {
    tableId: table.tableId,
    unitId: table.unitId,
    reference: table.reference,
    acceptedContentHash: table.acceptedContentHash,
    headerRows,
    columns: [...columns.values()].sort(
      (a, b) => a.columnNumber - b.columnNumber,
    ),
    reviewStatus: "pending_review" as const,
  };

  return {
    ...result,
    headerHash: contentHash(JSON.stringify(result)),
  };
}
const analyticsKeySchema = z.string()
  .regex(/^[a-z][a-z0-9_]{0,63}$/);

const analyticsColumnSchema = z.discriminatedUnion("role", [
  z.object({
    columnNumber: z.number().int().positive(),
    role: z.literal("dimension"),
    key: analyticsKeySchema,
  }).strict(),

  z.object({
    columnNumber: z.number().int().positive(),
    role: z.literal("measure"),
    metric: analyticsKeySchema,
    unit: z.string().trim().min(1).max(100),
    valueType: z.enum(["integer", "decimal", "percentage"]),
    dimensions: z.record(
      analyticsKeySchema,
      z.string().trim().min(1),
    ).default({}),
  }).strict(),

  z.object({
    columnNumber: z.number().int().positive(),
    role: z.literal("ignore"),
    reason: z.string().trim().min(1).max(500),
  }).strict(),
]);

export function defineAnalyticsColumns(
  table: GeneralAnalyticsTable,
  headerRows: readonly number[],
  input: unknown,
) {
  const headers = readGeneralHeaders(table, headerRows);

  const mapping = z.object({
    headerHash: z.string(),
    columns: z.array(analyticsColumnSchema),
  }).strict().parse(input);

  if (mapping.headerHash !== headers.headerHash) {
    throw new Error(
      "Headers changed; review the column mapping again.",
    );
  }

  const expected = new Set(
    headers.columns.map(item => item.columnNumber),
  );
  const seen = new Set<number>();
  const dimensionKeys = new Set<string>();

  for (const column of mapping.columns) {
    if (
      !expected.has(column.columnNumber) ||
      seen.has(column.columnNumber)
    ) {
      throw new Error("Unknown or duplicate mapped column.");
    }

    seen.add(column.columnNumber);

    if (column.role === "dimension") {
      if (dimensionKeys.has(column.key)) {
        throw new Error("Duplicate dimension key.");
      }

      dimensionKeys.add(column.key);
    }
  }

  if (seen.size !== expected.size) {
    throw new Error(
      "Assign a role to every column, including ignored columns.",
    );
  }

  for (const column of mapping.columns) {
    if (column.role !== "measure") continue;

    if (
      Object.keys(column.dimensions).some(
        key => dimensionKeys.has(key),
      )
    ) {
      throw new Error(
        "A fixed dimension conflicts with a row dimension.",
      );
    }
  }

  const result = {
    ...headers,
    columns: mapping.columns.sort(
      (a, b) => a.columnNumber - b.columnNumber,
    ),
    reviewStatus: "pending_review" as const,
  };

  return {
    ...result,
    mappingHash: contentHash(JSON.stringify(result)),
  };
}

export function parseAnalyticsNumber(
  rawText: string,
  options: {
    valueType: "integer" | "decimal" | "percentage";
    decimalSeparator: "." | "," | "٫";
    groupSeparator: "" | "." | "," | "٬" | " ";
  },
) {
  const config = z.object({
    valueType: z.enum(["integer", "decimal", "percentage"]),
    decimalSeparator: z.enum([".", ",", "٫"]),
    groupSeparator: z.enum(["", ".", ",", "٬", " "]),
  }).strict().parse(options);

  if (config.decimalSeparator === config.groupSeparator) {
    throw new Error(
      "Decimal and grouping separators must differ.",
    );
  }

  const invalid = (reason: string) => ({
    status: "needs_review" as const,
    rawText,
    value: null,
    reason,
  });

  if (rawText.length > 256) {
    return invalid("number_too_long");
  }

  let text = rawText.trim()
    .replace(
      /[٠-٩]/g,
      digit => String(digit.charCodeAt(0) - 1632),
    )
    .replace(
      /[۰-۹]/g,
      digit => String(digit.charCodeAt(0) - 1776),
    )
    .replace(/−/g, "-");

  if (!text) {
    return {
      status: "missing" as const,
      rawText,
      value: null,
    };
  }

  if (config.valueType === "percentage") {
    text = text.replace(/[%٪]$/, "").trim();
  }

  const negative = text.startsWith("-");
  text = text.replace(/^[+-]/, "");

  const parts = text.split(config.decimalSeparator);

  if (parts.length > 2) {
    return invalid("invalid_decimal_separator");
  }

  let integer = parts[0]!;
  const fraction = parts[1];

  if (
    config.groupSeparator &&
    integer.includes(config.groupSeparator)
  ) {
    const groups = integer.split(config.groupSeparator);

    if (
      !/^[0-9]{1,3}$/.test(groups[0]!) ||
      groups.slice(1).some(
        group => !/^[0-9]{3}$/.test(group),
      )
    ) {
      return invalid("invalid_digit_grouping");
    }

    integer = groups.join("");
  }

  if (
    !/^(0|[1-9][0-9]*)$/.test(integer) ||
    (
      fraction !== undefined &&
      !/^[0-9]+$/.test(fraction)
    )
  ) {
    return invalid("invalid_numeric_text");
  }

  if (
    config.valueType === "integer" &&
    fraction !== undefined
  ) {
    return invalid("integer_required");
  }

  const decimals = fraction?.replace(/0+$/, "") ?? "";
  const unsigned = integer + (
    decimals ? "." + decimals : ""
  );

  const value = negative && unsigned !== "0"
    ? "-" + unsigned
    : unsigned;

  return {
    status: "parsed" as const,
    rawText,
    value,
    valueType: config.valueType,
  };
}
const analyticsRowRoleSchema = z.object({
  rowNumber: z.number().int().positive(),
  role: z.enum([
    "detail",
    "subtotal",
    "grand_total",
    "context",
    "ignore",
  ]),
  reason: z.string().trim().min(1).max(500).optional(),
}).strict().refine(
  row =>
    !["context", "ignore"].includes(row.role) ||
    Boolean(row.reason),
  {
    message: "Explain why this row is not a numeric data row.",
  },
);

export function defineAnalyticsRows(
  table: GeneralAnalyticsTable,
  headerRows: readonly number[],
  columnInput: unknown,
  input: unknown,
) {
  const columns = defineAnalyticsColumns(
    table,
    headerRows,
    columnInput,
  );

  const mapping = z.object({
    mappingHash: z.string(),
    rows: z.array(analyticsRowRoleSchema),
  }).strict().parse(input);

  if (mapping.mappingHash !== columns.mappingHash) {
    throw new Error(
      "Column mapping changed; review the row roles again.",
    );
  }

  let sourceRows: number[];

  if (table.format === "structured_cells") {
    sourceRows = sheetSchema.parse(table.data).rows.map(
      row => row.rowNumber,
    );
  } else {
    if (!table.grid) {
      throw new Error("Table grid requires review.");
    }

    sourceRows = table.grid.map((_, index) => index + 1);
  }

  if (new Set(sourceRows).size !== sourceRows.length) {
    throw new Error("Duplicate source rows.");
  }

  const headers = new Set(columns.headerRows);

  const expected = new Set(
    sourceRows.filter(row => !headers.has(row)),
  );

  const seen = new Set<number>();

  for (const row of mapping.rows) {
    if (
      !expected.has(row.rowNumber) ||
      seen.has(row.rowNumber)
    ) {
      throw new Error(
        "Unknown, header or duplicate mapped row.",
      );
    }

    seen.add(row.rowNumber);
  }

  if (seen.size !== expected.size) {
    throw new Error(
      "Assign a role to every non-header source row.",
    );
  }

  const result = {
    ...columns,
    rows: mapping.rows.sort(
      (a, b) => a.rowNumber - b.rowNumber,
    ),
    reviewStatus: "pending_review" as const,
  };

  return {
    ...result,
    rowMappingHash: contentHash(JSON.stringify(result)),
  };
}
const analyticsSourceCellSchema =
  analyticsHeaderSheetSchema.shape.rows.element.shape.cells.element.extend({
    value: z.unknown().optional(),
    numberFormat: z.string().optional(),
  });

const analyticsSourceSheetSchema = analyticsHeaderSheetSchema.extend({
  rows: z.array(
    analyticsHeaderSheetSchema.shape.rows.element.extend({
      cells: z.array(analyticsSourceCellSchema),
    }),
  ),
});

export function createAnalyticsCellReader(
  table: GeneralAnalyticsTable,
) {
  const nativeRows = table.format === "structured_cells"
    ? analyticsSourceSheetSchema.parse(table.data).rows
    : null;

  type NativeEntry = {
    rowNumber: number;
    cell: z.infer<typeof analyticsSourceCellSchema>;
  };

  const nativeCells = new Map<string, NativeEntry>();
  const addresses = new Map<string, NativeEntry>();

  for (const row of nativeRows ?? []) {
    for (const cell of row.cells) {
      const key = row.rowNumber + ":" + cell.columnNumber;

      if (
        nativeCells.has(key) ||
        addresses.has(cell.address)
      ) {
        throw new Error("Duplicate source cell.");
      }

      const entry = { rowNumber: row.rowNumber, cell };

      nativeCells.set(key, entry);
      addresses.set(cell.address, entry);
    }
  }

  if (!nativeRows && !table.grid) {
    throw new Error("Table grid requires review.");
  }

  return (rowNumber: number, columnNumber: number) => {
    z.number().int().positive().parse(rowNumber);
    z.number().int().positive().parse(columnNumber);

    const entry = nativeCells.get(
      rowNumber + ":" + columnNumber,
    );

    const cell = entry?.cell;

    const htmlCell = nativeRows
      ? null
      : table.grid?.[rowNumber - 1]?.[columnNumber - 1]
        ?? null;

    const origin = cell
      ? addresses.get(cell.mergeMaster || cell.address)
      : null;

    if (cell && !origin) {
      throw new Error("Merged cell origin was not found.");
    }

    return {
      rawText: cell?.text ?? htmlCell?.text ?? null,
      rawValue: cell?.value ?? null,
      formula: cell?.formula ?? null,
      numberFormat: cell?.numberFormat ?? null,
      isMerged: cell
        ? Boolean(cell.mergeMaster)
        : Boolean(
            htmlCell &&
            (
              Number(htmlCell.rowSpan) > 1 ||
              Number(htmlCell.columnSpan) > 1
            ),
          ),

      isOrigin: cell
        ? !cell.mergeMaster || cell.mergeMaster === cell.address
        : htmlCell?.isOrigin ?? false,

      source: {
        tableId: table.tableId,
        unitId: table.unitId,
        reference: table.reference,
        acceptedContentHash: table.acceptedContentHash,
        rowNumber,
        columnNumber,
        cellAddress: cell?.address ?? null,

        origin: origin
          ? {
              rowNumber: origin.rowNumber,
              columnNumber: origin.cell.columnNumber,
              cellAddress: origin.cell.address,
            }
          : htmlCell
            ? {
                rowNumber: htmlCell.sourceRowNumber,
                columnNumber: htmlCell.sourceColumnNumber,
                cellAddress: null,
              }
            : null,
      },
    };
  };
}
