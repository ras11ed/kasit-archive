import { Readable } from "node:stream";
import { TextDecoder } from "node:util";
import { parse } from "csv-parse";
import { fileTypeFromBuffer } from "file-type";
import ExcelJS from "exceljs";
import type { ExtractedRow } from "./extract-xlsx.js";

export interface CsvInput {
  documentId: string;
  fileName: string;
  data: Uint8Array;
}

export interface CsvLimits {
  maxFileBytes: number;
  maxRows: number;
  maxColumns: number;
  maxCells: number;
  maxRecordCharacters?: number;
}

export interface CsvOptions {
  delimiter?: string;
}

function columnName(columnNumber: number): string {
  let result = "";
  let remaining = columnNumber;

  while (remaining > 0) {
    remaining -= 1;
    result = String.fromCharCode(65 + remaining % 26) + result;
    remaining = Math.floor(remaining / 26);
  }

  return result;
}

function* inputChunks(data: Uint8Array) {
  const chunkSize = 65536;

  for (let offset = 0; offset < data.byteLength; offset += chunkSize) {
    yield Buffer.from(data.subarray(offset, offset + chunkSize));
  }
}

export async function extractCsv(
  input: CsvInput,
  limits: CsvLimits,
  options: CsvOptions = {},
) {
  if (!input.documentId.trim() || !input.fileName.trim()) {
    throw new Error("Document ID and file name are required.");
  }

  if (!/\.csv$/i.test(input.fileName)) {
    throw new Error("The CSV reader requires a .csv file name.");
  }

  const maxRecordCharacters = limits.maxRecordCharacters ?? 1000000;

  const configuredLimits = {
    maxFileBytes: limits.maxFileBytes,
    maxRows: limits.maxRows,
    maxColumns: limits.maxColumns,
    maxCells: limits.maxCells,
    maxRecordCharacters,
  };

  for (const [name, value] of Object.entries(configuredLimits)) {
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new Error(`${name} must be a positive integer.`);
    }
  }

  if (
    !(input.data instanceof Uint8Array) ||
    input.data.byteLength === 0
  ) {
    throw new Error("CSV input must not be empty.");
  }

  if (input.data.byteLength > limits.maxFileBytes) {
    throw new Error("CSV exceeds the configured file size limit.");
  }

  let detected: Awaited<ReturnType<typeof fileTypeFromBuffer>>;

  try {
    detected = await fileTypeFromBuffer(input.data);
  } catch (error: unknown) {
    if (
      !(error instanceof Error) ||
      error.name !== "EndOfStreamError"
    ) {
      throw error;
    }
  }

  if (detected) {
    throw new Error(
      `Expected CSV text but detected ${detected.mime}.`,
    );
  }

  let text: string;

  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(
      input.data,
    );
  } catch {
    throw new Error(
      "CSV must use UTF-8 encoding. Export it as CSV UTF-8 first.",
    );
  }

  if (
    !text.trim() ||
    /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(text)
  ) {
    throw new Error("CSV contains empty or invalid text.");
  }

  const delimiter = options.delimiter ?? ",";

  if (![",", ";", "\t", "|"].includes(delimiter)) {
    throw new Error(
      "CSV delimiter must be comma, semicolon, tab or pipe.",
    );
  }

  const parser = parse({
    bom: true,
    delimiter,
    columns: false,
    cast: false,
    cast_date: false,
    trim: false,
    relax_column_count: false,
    skip_empty_lines: true,
    skip_records_with_error: false,
    max_record_size: maxRecordCharacters,
  });

  const source = Readable.from(inputChunks(input.data));

  source.on("error", error => parser.destroy(error));
  source.pipe(parser);

  const rows: ExtractedRow[] = [];
  let totalCells = 0;
  let columnCount = 0;
  let hasContent = false;

  try {
    for await (const value of parser) {
      if (
        !Array.isArray(value) ||
        value.some((field: unknown) => typeof field !== "string")
      ) {
        throw new Error("CSV parser returned an invalid record.");
      }

      const fields = value as string[];
      const rowNumber = rows.length + 1;

      if (rowNumber > limits.maxRows) {
        throw new Error("CSV exceeds the configured record limit.");
      }

      if (fields.length > limits.maxColumns) {
        throw new Error("CSV exceeds the configured column limit.");
      }

      totalCells += fields.length;

      if (totalCells > limits.maxCells) {
        throw new Error("CSV exceeds the configured cell limit.");
      }

      columnCount = Math.max(columnCount, fields.length);

      const cells = fields.map((field, index) => {
        const columnNumber = index + 1;

        if (field.trim()) {
          hasContent = true;
        }

        return {
          address: `${columnName(columnNumber)}${rowNumber}`,
          columnNumber,
          valueType: ExcelJS.ValueType.String,
          value: field,
          text: field,
          formula: null,
          numberFormat: "",
          mergeMaster: null,
        };
      });

      rows.push({
        rowNumber,
        hidden: false,
        cells,
      });
    }
  } finally {
    source.destroy();
    parser.destroy();
  }

  if (!hasContent) {
    throw new Error("CSV contains no nonempty values.");
  }

  return {
    documentId: input.documentId,
    fileName: input.fileName,
    extractionMethod: "native_csv" as const,
    extractorVersion: "csv-records-v1",
    contentFormat: "structured_cells" as const,
    encoding: "utf-8",
    delimiter,
    recordNumbering: "parsed_records_without_blank_lines",
    recordCount: rows.length,
    totalCells,
    table: {
      sheetNumber: 1,
      sheetName: input.fileName,
      rowCount: rows.length,
      columnCount,
      rows,
    },
    coverage: {
      records: true,
    },
    reviewStatus: "pending_review" as const,
  };
}
