import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { extractPdf } from "./src/extract-pdf.js";

async function main() {
  const [filePath, outputPath = "results/result.json", documentId = "local-demo"] = process.argv.slice(2);

  if (!filePath) {
    throw new Error("Usage: npm.cmd run extract -- <PDF path> [output.json] [documentId]");
  }

  const result = await extractPdf(new Uint8Array(await readFile(filePath)), documentId);
  const destination = resolve(outputPath);
  await mkdir(dirname(destination), { recursive: true });
  // Do not overwrite an existing extraction or source file.
  await writeFile(destination, JSON.stringify(result, null, 2), { encoding: "utf8", flag: "wx" });
  for (const page of result.pages) {
    console.log(`Page ${page.pageNumber}: ${page.text.length} characters; ${page.flags.join(", ") || "review required"}`);
  }
  console.log(`Saved ${result.pageCount} pages to: ${destination}`);
  console.log("Prototype output: all pages require review. OCR has not run.");
  if (result.pages.some((page) => page.error !== null)) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Cannot read the file.");
  process.exitCode = 1;
});
