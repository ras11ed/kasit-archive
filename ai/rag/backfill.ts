import "dotenv/config";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { neon, type NeonQueryFunction } from "@neondatabase/serverless";
import { knownIndex, fillDocumentVectors } from "./embedding-store";

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

export function options(args: string[]) {
  const { values } = parseArgs({
    args,
    options: {
      viewer: { type: "string" },
      document: { type: "string" },
      apply: { type: "boolean", default: false },
    },
  });
  const { viewer, document, apply } = values;
  if (
    !viewer ||
    !uuid.test(viewer) ||
    (document !== undefined && !uuid.test(document))
  ) {
    throw new Error(
      "Expected --viewer <user-uuid> [--document <uuid>] [--apply]",
    );
  }
  return { viewer, document, apply } as const;
}

export async function backfill(
  sql: NeonQueryFunction<false, false>,
  {
    viewer,
    document,
    apply,
  }: {
    viewer: string;
    document?: string;
    apply: boolean;
  },
) {
  // Preview returns counts only. The operator chooses a viewer and optionally
  // one specific document for a pilot. Sharing a file across programs counts once.
  const plan = await sql`
    WITH visible AS (
      SELECT DISTINCT document_id FROM archive_scope(${viewer}::uuid)
      WHERE published AND (${document ?? null}::uuid IS NULL OR document_id = ${document ?? null}::uuid)
    )
    SELECT v.document_id AS id, count(c.id)::int AS total,
      count(c.id) FILTER (WHERE c.embedding_bge_m3 IS NULL)::int AS missing
    FROM visible v LEFT JOIN rag_documents d ON d.id = v.document_id AND ${knownIndex(sql)}
    LEFT JOIN rag_chunks c ON c.document_id = d.id
    GROUP BY v.document_id ORDER BY v.document_id
  `;
  if (!plan.length) throw new Error("No published documents visible for this scope.");
  if (plan.some((row) => !row.total))
    throw new Error("A published document has no compatible index. Check its chunks first.");
  const pending = plan.filter((row) => row.missing > 0);
  const missing = pending.reduce((sum, row) => sum + Number(row.missing), 0);
  console.log(
    `BGE-M3 • published documents ${plan.length} • documents needing work ${pending.length} • missing vectors ${missing}`,
  );
  let written = 0;
  if (apply) {
    for (const row of pending) {
      written += await fillDocumentVectors(sql, row.id, { viewer });
    }
  }
  return { missing, written };
}

async function main() {
  const config = options(process.argv.slice(2));
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is missing.");
  const { written } = await backfill(neon(process.env.DATABASE_URL), config);
  console.log(
    config.apply
      ? `Filled ${written} vectors. Run the preview again to verify coverage.`
      : "Preview only. --apply writes missing vectors.",
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : "Embedding backfill failed.");
    process.exitCode = 1;
  });
}
