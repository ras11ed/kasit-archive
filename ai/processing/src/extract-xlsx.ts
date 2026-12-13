import { Buffer } from "node:buffer";
import { Readable } from "node:stream";
import ExcelJS, { type CellValue } from "exceljs";
import { detectDocumentType } from "./detect-document-type.js";

export interface XlsxInput {
  documentId: string;
  fileName: string;
  data: Uint8Array;
}

export interface XlsxLimits {
  maxFileBytes: number;
  maxSheets: number;
  maxRowsPerSheet: number;
  maxColumnsPerSheet: number;
  maxCells: number;
}

export interface ExtractedCell {
  address: string;
  columnNumber: number;
  valueType: number;
  value: CellValue;
  text: string;
  formula: string | null;
  numberFormat: string;
  mergeMaster: string | null;
}

export interface ExtractedRow {
  rowNumber: number;
  hidden: boolean;
  cells: ExtractedCell[];
}

export async function extractXlsx(
  input: XlsxInput,
  limits: XlsxLimits,
) {
  if (!input.documentId.trim() || !input.fileName.trim()) {
    throw new Error("Document ID and file name are required.");
  }

  const limitNames = [
    "maxFileBytes",
    "maxSheets",
    "maxRowsPerSheet",
    "maxColumnsPerSheet",
    "maxCells",
  ] as const;

  for (const name of limitNames) {
    const value = limits[name];

    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new Error(`${name} must be a positive integer.`);
    }
  }

  const detected = await detectDocumentType(
    input.data,
    limits.maxFileBytes,
  );

  if (detected.kind !== "xlsx") {
    throw new Error("The Excel reader requires an XLSX file.");
  }

  const workbook = new ExcelJS.Workbook();

  await workbook.xlsx.read(
    Readable.from([Buffer.from(input.data)]),
  );

  if (
    workbook.worksheets.length === 0 ||
    workbook.worksheets.length > limits.maxSheets
  ) {
    throw new Error("Workbook has an unsupported sheet count.");
  }

  let totalCells = 0;
  let formulasWithoutResults = 0;
  let totalImages = 0;

  const sheets = workbook.worksheets.map((worksheet, index) => {
    if (
      worksheet.rowCount > limits.maxRowsPerSheet ||
      worksheet.columnCount > limits.maxColumnsPerSheet
    ) {
      throw new Error(
        `Sheet "${worksheet.name}" exceeds configured dimensions.`,
      );
    }

    const rows: ExtractedRow[] = [];

    worksheet.eachRow(
      { includeEmpty: false },
      (row, rowNumber) => {
        const cells: ExtractedCell[] = [];

        row.eachCell(
          { includeEmpty: false },
          (cell, columnNumber) => {
            const value = cell.value;

            if (value === null || value === undefined) {
              return;
            }

            totalCells += 1;

            if (totalCells > limits.maxCells) {
              throw new Error(
                "Workbook exceeds the configured cell count limit.",
              );
            }

            const hasFormula =
              cell.type === ExcelJS.ValueType.Formula;

            if (
              hasFormula &&
              typeof value === "object" &&
              (!("result" in value) || value.result === undefined)
            ) {
              formulasWithoutResults += 1;
            }

            cells.push({
              address: cell.address,
              columnNumber,
              valueType: cell.type,
              value,
              text: cell.text,
              formula: hasFormula ? cell.formula ?? null : null,
              numberFormat: cell.numFmt,
              mergeMaster: cell.isMerged
                ? cell.master.address
                : null,
            });
          },
        );

        if (cells.length > 0) {
          rows.push({
            rowNumber,
            hidden: Boolean(row.hidden),
            cells,
          });
        }
      },
    );

    const backgroundImageId = worksheet.getBackgroundImageId();

    const imageCount =
      worksheet.getImages().length +
      (backgroundImageId !== undefined &&
      backgroundImageId !== null
        ? 1
        : 0);

    totalImages += imageCount;

    return {
      sheetId: worksheet.id,
      sheetNumber: index + 1,
      sheetName: worksheet.name,
      state: worksheet.state,
      rowCount: worksheet.rowCount,
      columnCount: worksheet.columnCount,
      merges: [...worksheet.model.merges],
      headerFooter: { ...worksheet.headerFooter },
      imageCount,
      rows,
    };
  });

  const flags: string[] = [];

  if (totalCells === 0) {
    flags.push("no_cell_values");
  }

  if (formulasWithoutResults > 0) {
    flags.push("formula_results_missing");
  }

  if (totalImages > 0) {
    flags.push("images_require_processing");
  }

  return {
    documentId: input.documentId,
    fileName: input.fileName,
    extractionMethod: "native_xlsx" as const,
    extractorVersion: "xlsx-cells-v1",
    contentFormat: "structured_cells" as const,
    date1904: Boolean(workbook.properties.date1904),
    sheetCount: sheets.length,
    totalCells,
    formulasWithoutResults,
    sheets,
    flags,
    coverage: {
      cells: true,
      images: false,
      charts: false,
    },
    requiresImageAssessment: totalImages > 0,
    reviewStatus: "pending_review" as const,
  };
}
