import { z } from "zod";

export const approvalSchema = z.discriminatedUnion("method", [
  z.object({
    method: z.literal("automatic"),
    policyVersion: z.enum([
      "ocr-block-min-average-v1",
      "ocr-block-min-average-v2",
    ]),
    threshold: z.number().gt(0).max(1),
  }),
  z.object({
    method: z.literal("human"),
    reviewerName: z.string().trim().min(1),
    reviewedAt: z.string().refine(
      value => Number.isFinite(Date.parse(value)),
    ),
  }),
]);
