import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { isDeepStrictEqual } from "node:util";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { parse } from "csv-parse/sync";
import { assessDocxQuality } from "./assess-docx-quality.js";

import type { processFile } from "./process-file.js";
import type { ExtractedRow } from "./extract-xlsx.js";

type ProcessedFile = Awaited<ReturnType<typeof processFile>>;

type CheckStatus = "passed" | "failed" | "not_checked";

interface QualityCheck {
  id: string;
  status: CheckStatus;
  description: string;
}

interface NativeSheet {
  sheetNumber: number;
  sheetName: string;
  rowCount: number;
  columnCount: number;
  state?: string;
  merges: readonly string[];
  rows: ExtractedRow[];
}

function structure(sheets: readonly NativeSheet[]) {
  return sheets.map(sheet => ({
    sheetNumber: sheet.sheetNumber,
    sheetName: sheet.sheetName,
    rowCount: sheet.rowCount,
    columnCount: sheet.columnCount,
    state: sheet.state ?? null,
    merges: [...sheet.merges].sort(),
    rows: sheet.rows.map(row => ({
      rowNumber: row.rowNumber,
      addresses: row.cells.map(cell => cell.address),
    })),
  }));
}

function values(sheets: readonly NativeSheet[]) {
  return sheets.map(sheet => ({
    sheetNumber: sheet.sheetNumber,
    rows: sheet.rows.map(row => ({
      rowNumber: row.rowNumber,
      cells: row.cells.map(cell => ({
        address: cell.address,
        value: cell.value,
        text: cell.text,
        formula: cell.formula,
        numberFormat: cell.numberFormat,
        mergeMaster: cell.mergeMaster,
      })),
    })),
  }));
}

function columnName(column: number): string {
  let name = "";

  while (column > 0) {
    column -= 1;
    name = String.fromCharCode(65 + column % 26) + name;
    column = Math.floor(column / 26);
  }

  return name;
}

export async function assessNativeQuality(
  result: ProcessedFile,
  originalData: Uint8Array,
) {
  if (result.kind === "docx") {
    return assessDocxQuality(result, originalData);
  }

  if (result.kind !== "xlsx" && result.kind !== "csv") {
    return null;
  }
  const sourceSha256 = createHash("sha256")
    .update(originalData)
    .digest("hex");

  if (
    sourceSha256 !== result.document.source.sha256 ||
    originalData.byteLength !== result.document.source.sizeBytes
  ) {
    throw new Error("Quality assessment source does not match.");
  }

  const checks: QualityCheck[] = [];

  function add(
    id: string,
    passed: boolean,
    description: string,
  ): void {
    checks.push({
      id,
      status: passed ? "passed" : "failed",
      description,
    });
  }

  try {
    let expected: NativeSheet[];
    let actual: NativeSheet[];

    if (result.kind === "csv") {
      const text = new TextDecoder("utf-8", {
        fatal: true,
      }).decode(originalData);

      const parsed: unknown = parse(text, {
        bom: true,
        delimiter: result.document.content.delimiter,
        columns: false,
        cast: false,
        cast_date: false,
        trim: false,
        relax_column_count: false,
        skip_empty_lines: true,
        skip_records_with_error: false,
        max_record_size: 1000000,
      });

      if (
        !Array.isArray(parsed) ||
        parsed.some(record =>
          !Array.isArray(record) ||
          record.some(field => typeof field !== "string")
        )
      ) {
        throw new Error("Unexpected CSV audit result.");
      }

      const records = parsed as string[][];

      const rows: ExtractedRow[] = records.map(
        (fields, rowIndex) => ({
          rowNumber: rowIndex + 1,
          hidden: false,
          cells: fields.map((field, columnIndex) => ({
            address:
              `${columnName(columnIndex + 1)}${rowIndex + 1}`,
            columnNumber: columnIndex + 1,
            valueType: ExcelJS.ValueType.String,
            value: field,
            text: field,
            formula: null,
            numberFormat: "",
            mergeMaster: null,
          })),
        }),
      );

      expected = [{
        sheetNumber: 1,
        sheetName: result.document.source.fileName,
        rowCount: records.length,
        columnCount: records[0]?.length ?? 0,
        merges: [],
        rows,
      }];

      actual = [{
        ...result.document.content.table,
        merges: [],
      }];
    } else {
      const workbook = new ExcelJS.Workbook();

      await workbook.xlsx.read(
        Readable.from([Buffer.from(originalData)]),
      );

      let missingFormulaResults = 0;

      expected = workbook.worksheets.map(
        (worksheet, sheetIndex) => {
          const rows: ExtractedRow[] = [];

          worksheet.eachRow(
            { includeEmpty: false },
            (row, rowNumber) => {
              const cells: ExtractedRow["cells"] = [];

              row.eachCell(
                { includeEmpty: false },
                (cell, columnNumber) => {
                  const value = cell.value;

                  if (value === null || value === undefined) {
                    return;
                  }

                  const hasFormula =
                    cell.type === ExcelJS.ValueType.Formula;

                  if (
                    hasFormula &&
                    (
                      typeof value !== "object" ||
                      !("result" in value) ||
                      value.result === undefined
                    )
                  ) {
                    missingFormulaResults += 1;
                  }

                  cells.push({
                    address: cell.address,
                    columnNumber,
                    valueType: cell.type,
                    value,
                    text: cell.text,
                    formula: hasFormula
                      ? cell.formula ?? null
                      : null,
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

          return {
            sheetNumber: sheetIndex + 1,
            sheetName: worksheet.name,
            rowCount: worksheet.rowCount,
            columnCount: worksheet.columnCount,
            state: worksheet.state,
            merges: [...worksheet.model.merges],
            rows,
          };
        },
      );

      actual = result.document.content.sheets;

      add(
        "formula_results_available",
        missingFormulaResults === 0,
        "التحقق من وجود نتائج مخزنة للمعادلات؛ لا يعيد حسابها.",
      );

      const zip = await JSZip.loadAsync(originalData);

      const hasVisualParts = Object.values(zip.files).some(
        entry =>
          !entry.dir &&
          /^xl\/(?:drawings|charts|media|embeddings)\//i
            .test(entry.name),
      );

      add(
        "no_unassessed_visual_parts",
        !hasVisualParts,
        "وجود صور أو رسومات أو مخططات أو عناصر مضمنة يتطلب مراجعة تغطيتها.",
      );
    }

    add(
      "structure_matches_source",
      isDeepStrictEqual(
        structure(expected),
        structure(actual),
      ),
      "مقارنة الأوراق والصفوف وعناوين الخلايا وبنية الدمج مع قراءة المصدر.",
    );

    add(
      "cell_values_match_source",
      isDeepStrictEqual(
        values(expected),
        values(actual),
      ),
      "مقارنة القيم والنصوص والمعادلات وتنسيقات الأرقام ومراجع الدمج.",
    );
  } catch {
    checks.push({
      id: "source_comparison_available",
      status: "not_checked",
      description:
        "تعذّر إكمال المقارنة مع الأصل؛ لا يمكن إعطاء سكور مكتمل.",
    });
  }

  const passedChecks = checks.filter(
    check => check.status === "passed",
  ).length;

  const hasUnchecked = checks.some(
    check => check.status === "not_checked",
  );

  return {
    schemaVersion: 1,
    policyVersion: "native-quality-checks-v1",
    documentId: result.document.documentId,
    fileKind: result.kind,
    sourceSha256,
    scope: "native_cell_extraction",

    scoreKind: "check_pass_rate_not_accuracy",

    qualityScorePercent: hasUnchecked || checks.length === 0
      ? null
      : Math.round(passedChecks / checks.length * 10000) / 100,

    passedChecks,
    totalChecks: checks.length,
    checks,

    calibrated: false,
    automaticAcceptanceAllowed: false,
    requiresHumanReview: true,

    limitations: [
      "السكور نسبة نجاح الفحوص، وليس احتمال صحة النص.",
      "المقارنة تستخدم مكتبات القراءة نفسها ولا تثبت صحة القارئ بشكل مستقل.",
      "لا يتحقق التقرير من صحة المعلومات المكتوبة داخل الملف.",
      "لا يتحقق التقرير من صحة حساب المعادلات.",
    ],
  };
}