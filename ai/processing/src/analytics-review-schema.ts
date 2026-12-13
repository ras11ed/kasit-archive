import { z } from "zod";
import { hashSchema } from "./document-schemas.js";
import { humanApprovalSchema } from "./approval-schema.js";
import { parseAnalyticsNumber } from "./analytics-facts.js";

const cellReferenceSchema = z.object({
  tableId: z.string().trim().min(1),
  rowNumber: z.number().int().positive(),
  columnNumber: z.number().int().positive(),
}).strict();

const reviewedNumberSchema = z.string()
  .max(256)
  .transform((text, context) => {
    const number = parseAnalyticsNumber(text, {
      valueType: "decimal",
      decimalSeparator: ".",
      groupSeparator: "",
    });

    if (number.status !== "parsed") {
      context.addIssue({
        code: "custom",
        message: "Enter a numeric value without grouping separators.",
      });

      return z.NEVER;
    }

    return number.value;
  });

const reasonSchema = z.string().trim().min(1).max(2000);

const decisionSchema = z.discriminatedUnion("action", [
  z.object({
    source: cellReferenceSchema,
    action: z.literal("approve"),
  }).strict(),

  z.object({
    source: cellReferenceSchema,
    action: z.literal("correct"),
    correctedValue: reviewedNumberSchema,
    correctedDimensions: z.record(
      z.string().min(1),
      z.string().trim().min(1).max(2000),
    ).optional(),
    reason: reasonSchema,
  }).strict(),

  z.object({
    source: cellReferenceSchema,
    action: z.literal("exclude"),
    reason: reasonSchema,
  }).strict(),
]);

export const analyticsReviewSchema = z.object({
  schemaVersion: z.literal(1),
  documentId: z.string().trim().min(1),
  sourceSha256: hashSchema,
  acceptedFileSha256: hashSchema,
  draftHash: hashSchema,
  approval: humanApprovalSchema,
  decisions: z.array(decisionSchema).min(1),
}).strict().superRefine((review, context) => {
  const seen = new Set<string>();

  review.decisions.forEach((decision, index) => {
    const source = decision.source;

    const key = JSON.stringify([
      source.tableId,
      source.rowNumber,
      source.columnNumber,
    ]);

    if (seen.has(key)) {
      context.addIssue({
        code: "custom",
        message: "Duplicate decision for the same source cell.",
        path: ["decisions", index],
      });
    }

    seen.add(key);
  });
});