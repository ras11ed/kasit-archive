import { z } from "zod";

const text = z.string().trim().min(1);
const optionalText = z.string().trim().optional().transform((v) => v || undefined);
const positiveInteger = z.string().regex(/^[1-9]\d*$/, "must be a positive integer").optional();

const schema = z
  .object({
    // Database: Neon Postgres with pgvector, shared by every part of the project.
    DATABASE_URL: z.url(),

    // Mistral: OCR (processing) and the assistant (rag)
    MISTRAL_API_KEY: text,
    MISTRAL_MODEL: text.default("mistral-medium-latest"),
    MISTRAL_OCR_MODEL: text.default("mistral-ocr-latest"),
    EMBEDDING_PROVIDER: z.enum(["e5", "mistral"]).default("mistral"),

    // AI service (ai/server.ts), reached only by the web app
    AI_SERVICE_URL: z.url().default("http://127.0.0.1:4100"),
    AI_SERVICE_TOKEN: z.string().min(16, "must be at least 16 characters"),
    AI_RESULTS_DIR: optionalText,

    // Document processing (read by ai/processing; its defaults apply when unset)
    PROCESSING_PDF_OCR_MODE: z.enum(["native_only", "missing_text", "all_pages"]).optional(),
    PROCESSING_REVIEW_THRESHOLD: z.string().regex(/^(0(\.\d+)?|1(\.0+)?)$/, "must be in (0, 1]").optional(),
    PROCESSING_MAX_FILE_BYTES: positiveInteger,
    PROCESSING_MAX_PAGES: positiveInteger,
    PROCESSING_MAX_IMAGE_PIXELS: positiveInteger,
    PROCESSING_DOCX_MAX_IMAGES: positiveInteger,
    PROCESSING_DOCX_MAX_IMAGE_BYTES: positiveInteger,
    PROCESSING_XLSX_MAX_SHEETS: positiveInteger,
    PROCESSING_XLSX_MAX_ROWS: positiveInteger,
    PROCESSING_XLSX_MAX_COLUMNS: positiveInteger,
    PROCESSING_XLSX_MAX_CELLS: positiveInteger,
    PROCESSING_CSV_DELIMITER: optionalText,
    MISTRAL_OCR_TIMEOUT_MS: positiveInteger,
  });

function load() {
  const result = schema.safeParse(process.env);

  if (!result.success) {
    // Names and reasons only; values are never printed.
    const problems = result.error.issues.map(
      (issue) => `  ${issue.path.join(".")}: ${issue.message.endsWith("received undefined") ? "missing" : issue.message}`
    );
    throw new Error(
      `Invalid environment (root .env, see .env.example):\n${problems.join("\n")}\n` +
        "Start the apps with their npm scripts, which load the root .env."
    );
  }

  for (const key of ["MISTRAL_MODEL", "MISTRAL_OCR_MODEL", "AI_SERVICE_URL"] as const) {
    process.env[key] ??= result.data[key];
  }

  return result.data;
}

export const env = load();
