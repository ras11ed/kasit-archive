// Web application configuration. The AI worker validates its own credentials.
import { z } from "zod";

const text = z.string().trim().min(1);
const optionalText = z.string().trim().optional().transform((v) => v || undefined);

const schema = z
  .object({
    // Database: Neon Postgres with pgvector, shared by every part of the project.
    DATABASE_URL: z.url(),

    // Web app
    APP_BASE_URL: z.url(),
    ADMIN_EMAILS: z
      .string()
      .default("")
      .transform((v) => v.split(",").map((e) => e.trim().toLowerCase()).filter(Boolean)),

    // Auth0
    AUTH0_DOMAIN: text,
    AUTH0_CLIENT_ID: text,
    AUTH0_CLIENT_SECRET: text,
    AUTH0_SECRET: z.string().min(32, "must be at least 32 characters (openssl rand -hex 32)"),

    // Cloudflare R2
    R2_ACCOUNT_ID: optionalText,
    R2_ENDPOINT: z.url().optional().or(z.literal("").transform(() => undefined)),
    R2_ACCESS_KEY_ID: text,
    R2_SECRET_ACCESS_KEY: text,
    R2_BUCKET_NAME: text,

    // AI service (ai/server.ts), reached only by the web app
    AI_SERVICE_URL: z.url().optional(),
    AI_SERVICE_TOKEN: z.string().min(16, "must be at least 16 characters").optional(),
  })
  .refine((env) => !env.AI_SERVICE_URL || env.AI_SERVICE_TOKEN, {
    path: ["AI_SERVICE_TOKEN"],
    message: "required when AI_SERVICE_URL is set",
  })
  .refine((env) => env.R2_ENDPOINT || env.R2_ACCOUNT_ID, {
    path: ["R2_ENDPOINT"],
    message: "set R2_ENDPOINT or R2_ACCOUNT_ID",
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


  return result.data;
}

export const env = load();
