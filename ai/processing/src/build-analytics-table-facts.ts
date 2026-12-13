import { z } from "zod";
import {
  createAnalyticsCellReader,
  defineAnalyticsRows,
  parseAnalyticsNumber,
  type GeneralAnalyticsTable,
} from "./analytics-facts.js";
import { contentHash } from "./reviewable-document.js";

const numericFormatSchema = z.object({
  columnNumber: z.number().int().positive(),
  decimalSeparator: z.enum([".", ",", "٫"]),
  groupSeparator: z.enum(["", ".", ",", "٬", " "]),
  percentageScale: z.enum(["points", "fraction"]).optional(),
}).strict().refine(
  item => item.decimalSeparator !== item.groupSeparator,
  {
    message: "Decimal and grouping separators must differ.",
  },
);

function fractionToPercentagePoints(value: string): string {
  const negative = value.startsWith("-");

  const [integer, fraction = ""] = value
    .replace(/^-/, "")
    .split(".");

  const digits = fraction.padEnd(2, "0");

  const whole = (integer! + digits.slice(0, 2))
    .replace(/^0+(?=[0-9])/, "");

  const rest = digits.slice(2).replace(/0+$/, "");
  const unsigned = whole + (rest ? "." + rest : "");

  return negative && unsigned !== "0"
    ? "-" + unsigned
    : unsigned;
}

export function buildAnalyticsTableFacts(
  table: GeneralAnalyticsTable,
  headerRows: readonly number[],
  columnInput: unknown,
  rowInput: unknown,
  numberInput: unknown,
) {
  if (table.issues.length) {
    throw new Error("Resolve table structure issues first.");
  }

  const mapping = defineAnalyticsRows(
    table,
    headerRows,
    columnInput,
    rowInput,
  );

  const formats = z.object({
    rowMappingHash: z.string(),
    columns: z.array(numericFormatSchema),
  }).strict().parse(numberInput);

  if (formats.rowMappingHash !== mapping.rowMappingHash) {
    throw new Error(
      "Row mapping changed; review numeric formats again.",
    );
  }

  const measures = mapping.columns.filter(
    item => item.role === "measure",
  );

  const dimensions = mapping.columns.filter(
    item => item.role === "dimension",
  );

  const byColumn = new Map(
    formats.columns.map(item => [item.columnNumber, item]),
  );

  if (
    byColumn.size !== formats.columns.length ||
    byColumn.size !== measures.length ||
    measures.some(item => !byColumn.has(item.columnNumber))
  ) {
    throw new Error(
      "Provide one numeric format for every measure column.",
    );
  }

  for (const column of measures) {
    const format = byColumn.get(column.columnNumber)!;

    if (
      (
        column.valueType === "percentage" &&
        !format.percentageScale
      ) ||
      (
        column.valueType !== "percentage" &&
        format.percentageScale
      )
    ) {
      throw new Error(
        "Specify percentageScale only for percentage columns.",
      );
    }
  }

  const read = createAnalyticsCellReader(table);

  const facts = mapping.rows
    .filter(row => !["context", "ignore"].includes(row.role))
    .flatMap(row => {
      const rowDimensions = dimensions.map(column => {
        const cell = read(row.rowNumber, column.columnNumber);

        return {
          key: column.key,
          value: cell.rawText?.trim() || null,
          source: cell.source,
        };
      });

      return measures.map(column => {
        const cell = read(row.rowNumber, column.columnNumber);
        const format = byColumn.get(column.columnNumber)!;
        const issues: string[] = [];

let native: unknown = cell.rawValue;
        if (cell.formula) {
          native = typeof native === "object" && native !== null
            ? (native as Record<string, unknown>).result
            : undefined;

          if (native === undefined || native === null) {
            issues.push("formula_result_missing");
          }
        }

        const nativeNumber = typeof native === "number";

        if (
          nativeNumber &&
          (
            !Number.isFinite(native) ||
            (
              Number.isInteger(native) &&
              !Number.isSafeInteger(native)
            )
          )
        ) {
          issues.push("unsafe_native_number");
        }

        if (cell.isMerged) {
          issues.push("merged_measure_requires_review");
        }

        if (rowDimensions.some(item => item.value === null)) {
          issues.push("missing_dimension");
        }

        const text = nativeNumber
          ? String(native)
          : cell.rawText ?? "";

        const numeric = parseAnalyticsNumber(text, {
          valueType: column.valueType,
          decimalSeparator: nativeNumber
            ? "."
            : format.decimalSeparator,
          groupSeparator: nativeNumber
            ? ""
            : format.groupSeparator,
        });

        if (
          format.percentageScale === "fraction" &&
          !nativeNumber &&
          /[%٪]/.test(text)
        ) {
          issues.push("percentage_scale_conflict");
        }

        let value = numeric.value;

        if (numeric.status !== "parsed") {
          issues.push(
            numeric.status === "missing"
              ? "missing_value"
              : numeric.reason,
          );
        } else if (format.percentageScale === "fraction") {
          value = fractionToPercentagePoints(numeric.value);
        }

        return {
          metric: column.metric,
          unit: column.unit,
          valueType: column.valueType,
          rowRole: row.role,
          dimensions: rowDimensions,
          fixedDimensions: column.dimensions,
          cell,
          numericStatus: issues.length
            ? "needs_review" as const
            : "parsed" as const,
          value: issues.length ? null : value,
          issues,
          reviewStatus: "pending_review" as const,
        };
      });
    });

  const result = {
    mapping,
    numericFormats: [...formats.columns].sort(
      (a, b) => a.columnNumber - b.columnNumber,
    ),
    facts,
    reviewStatus: "pending_review" as const,
  };

  return {
    ...result,
    factsHash: contentHash(JSON.stringify(result)),
  };
}