import { randomUUID } from "node:crypto";
import {
  readFile,
  realpath,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import {
  approveAnalyticsDocument,
} from "./approve-analytics-document.js";

const storedAnalyticsSchema = z.object({
  schemaVersion: z.literal(1),

  storage: z.object({
    acceptedFile: z.string()
      .regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/),
    plan: z.unknown(),
  }).strict(),

  review: z.unknown(),
}).passthrough();

export async function loadApprovedAnalytics(
  filePath: string,
) {
  const absolutePath = await realpath(resolve(filePath));
  const folder = dirname(absolutePath);

  const parsed = storedAnalyticsSchema.parse(
    JSON.parse(await readFile(absolutePath, "utf8")),
  );

  const { storage, ...saved } = parsed;

  const acceptedPath = await realpath(
    resolve(folder, storage.acceptedFile),
  );

  if (dirname(acceptedPath) !== folder) {
    throw new Error(
      "Acceptance must stay in the same document folder.",
    );
  }

  const expected = await approveAnalyticsDocument(
    acceptedPath,
    storage.plan,
    saved.review,
  );

  if (!isDeepStrictEqual(saved, expected)) {
    throw new Error(
      "Saved analytics changed after approval.",
    );
  }

  return expected;
}

export async function saveApprovedAnalytics(
  acceptedFilePath: string,
  plan: unknown,
  reviewInput: unknown,
) {
  const planSnapshot: unknown = structuredClone(plan);
  const reviewSnapshot: unknown = structuredClone(reviewInput);

  const acceptedPath = await realpath(
    resolve(acceptedFilePath),
  );

  const approved = await approveAnalyticsDocument(
    acceptedPath,
    planSnapshot,
    reviewSnapshot,
  );

  const filePath = resolve(
    dirname(acceptedPath),
    "analytics-approved-" + randomUUID() + ".json",
  );

  await writeFile(filePath, JSON.stringify({
    ...approved,

    storage: {
      acceptedFile: basename(acceptedPath),
      plan: planSnapshot,
    },
  }, null, 2), {
    encoding: "utf8",
    flag: "wx",
  });

  return {
    filePath,
    approved: await loadApprovedAnalytics(filePath),
  };
}
