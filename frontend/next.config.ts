import path from "node:path";
import { config as loadEnv } from "dotenv";
import type { NextConfig } from "next";

// The project has one environment file, at the repository root (schema: lib/env.ts).
loadEnv({ path: path.resolve(__dirname, "../.env"), quiet: true });

const nextConfig: NextConfig = {
  experimental: {
    agentFeedback: true,
    // Upload route allows 30 MB files; the proxy default of 10 MB truncates them
    proxyClientMaxBodySize: "31mb",
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    root: __dirname,
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;