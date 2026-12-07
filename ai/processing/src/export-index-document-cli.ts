import { randomUUID } from "node:crypto";
import { realpath, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { loadAcceptedDocument } from "./load-accepted-document.js";
import { buildIndexDocumentInput } from "./build-index-document.js";

export async function exportIndexDocument(
  acceptedFilePath: string,
) {
  const absolutePath = await realpath(
    resolve(acceptedFilePath),
  );

  const document = await loadAcceptedDocument(
    absolutePath,
  );

  const input = buildIndexDocumentInput(document);

  const outputPath = resolve(
    dirname(absolutePath),
    `index-input-${randomUUID()}.json`,
  );

  await writeFile(
    outputPath,
    JSON.stringify(input, null, 2) + "\n",
    {
      encoding: "utf8",
      flag: "wx",
    },
  );

  return {
    input,
    outputPath,
  };
}

export async function runExportIndexCli(
  args: readonly string[] = process.argv.slice(2),
): Promise<void> {
  if (args.length !== 1 || !args[0]?.trim()) {
    throw new Error(
      "Usage: export-index-document-cli.ts <accepted-file-path>",
    );
  }

  const result = await exportIndexDocument(args[0]);

  console.log(`Document: ${result.input.documentId}`);
  console.log(`File: ${result.input.fileName}`);
  console.log(`Sections: ${result.input.sections.length}`);

  console.table(
    result.input.sections.map((section, index) => ({
      section: index + 1,
      location: section.location,
      characters: section.text.length,
    })),
  );

  console.log(`Output file: ${result.outputPath}`);
  console.log(
    "Prepared for indexing. No API request was made.",
  );
}

if (
  process.argv[1] &&
  import.meta.url ===
    pathToFileURL(resolve(process.argv[1])).href
) {
  runExportIndexCli().catch((error: unknown) => {
    console.error(
      error instanceof Error
        ? error.message
        : "Export failed.",
    );

    process.exitCode = 1;
  });
}