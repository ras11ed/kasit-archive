
import { defineConfig } from "drizzle-kit";
import { config } from "dotenv";

// The project has one environment file, at the repository root.
config({ path: "../.env", quiet: true });

export default defineConfig({
  schema: "./lib/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL!,
  },
});
