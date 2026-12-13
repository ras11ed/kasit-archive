import { readFile, stat } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { MistralOcrProvider } from "./mistral-ocr-provider.js";
import { processAndSaveFile } from "./process-and-save.js";
import type { FileProcessingOptions } from "./process-file.js";
import type { PdfOcrMode } from "./process-document.js";
import type {
  OcrProvider,
  ImageOcrProvider,
} from "./ocr-provider.js";

function positiveIntegerSetting(
  name: string,
  fallback: number,
): number {
  const raw = process.env[name]?.trim() ?? String(fallback);

  if (!/^[1-9]\d*$/.test(raw)) {
    throw new Error(`${name} must be a positive integer.`);
  }

  const value = Number(raw);

  if (!Number.isSafeInteger(value)) {
    throw new Error(`${name} is too large.`);
  }

  return value;
}

function ocrProviderFromEnvironment():
  (OcrProvider & ImageOcrProvider) | undefined {
  const apiKey = process.env.MISTRAL_API_KEY?.trim();

  if (!apiKey) {
    return undefined;
  }

  let instance: MistralOcrProvider | undefined;

  function getProvider(): MistralOcrProvider {
    if (!instance) {
      const model = process.env.MISTRAL_OCR_MODEL?.trim();

      if (!model) {
        throw new Error("MISTRAL_OCR_MODEL is required for OCR.");
      }

      instance = new MistralOcrProvider({
        apiKey: apiKey!,
        model,
        timeoutMs: positiveIntegerSetting(
          "MISTRAL_OCR_TIMEOUT_MS",
          120000,
        ),
      });
    }

    return instance;
  }

  const provider: OcrProvider & ImageOcrProvider = {
    name: "mistral",
    extractPdf: input => getProvider().extractPdf(input),
    extractImage: input => getProvider().extractImage(input),
  };

  return provider;
}

export type { PdfOcrMode };

export function fileProcessingOptionsFromEnvironment(
  mode: PdfOcrMode,
): FileProcessingOptions {
  const maxFileBytes = positiveIntegerSetting(
    "PROCESSING_MAX_FILE_BYTES",
    20971520,
  );

  return {
    limits: {
      maxFileBytes,
      maxPages: positiveIntegerSetting(
        "PROCESSING_MAX_PAGES",
        100,
      ),
      maxImagePixels: positiveIntegerSetting(
        "PROCESSING_MAX_IMAGE_PIXELS",
        40000000,
      ),
      docx: {
        maxImages: positiveIntegerSetting(
          "PROCESSING_DOCX_MAX_IMAGES",
          100,
        ),
        maxTotalImageBytes: positiveIntegerSetting(
          "PROCESSING_DOCX_MAX_IMAGE_BYTES",
          20971520,
        ),
      },
      xlsx: {
        maxSheets: positiveIntegerSetting(
          "PROCESSING_XLSX_MAX_SHEETS",
          100,
        ),
        maxRowsPerSheet: positiveIntegerSetting(
          "PROCESSING_XLSX_MAX_ROWS",
          100000,
        ),
        maxColumnsPerSheet: positiveIntegerSetting(
          "PROCESSING_XLSX_MAX_COLUMNS",
          1000,
        ),
        maxCells: positiveIntegerSetting(
          "PROCESSING_XLSX_MAX_CELLS",
          500000,
        ),
      },
    },
    reviewThreshold: Number(
      process.env.PROCESSING_REVIEW_THRESHOLD?.trim() ?? "0.9",
    ),
    ocrMode: mode,
    ocrProvider: ocrProviderFromEnvironment(),
    csvDelimiter: process.env.PROCESSING_CSV_DELIMITER === "tab"
      ? "\t"
      : process.env.PROCESSING_CSV_DELIMITER ?? ",",
  };
}

export async function runFileCli(
  args: readonly string[] = process.argv.slice(2),
): Promise<void> {
  const [inputPath, documentId, mode = "native_only"] = args;

  if (
    args.length < 2 ||
    args.length > 3 ||
    !inputPath?.trim() ||
    !documentId?.trim() ||
    (mode !== "native_only" && mode !== "missing_text" && mode !== "all_pages")
  ) {
    throw new Error(
      "Usage: process-file-cli.ts <file-path> <document-id> " +
      "[native_only|all_pages|missing_text]",
    );
  }

  const options = fileProcessingOptionsFromEnvironment(mode);
  const maxFileBytes = options.limits.maxFileBytes;

  const absoluteInputPath = resolve(inputPath);
  const info = await stat(absoluteInputPath);

  if (!info.isFile() || info.size === 0) {
    throw new Error("Input must be a nonempty file.");
  }

  if (info.size > maxFileBytes) {
    throw new Error("Input exceeds the configured file size limit.");
  }

  const data = await readFile(absoluteInputPath);

  console.log("Processing file...");

  const completed = await processAndSaveFile(
    {
      documentId,
      fileName: basename(absoluteInputPath),
      data,
    },
    options,
    undefined,
  );

  const { result, saved, accepted, indexExport } = completed;

  console.log(`File type: ${result.kind}`);
  console.log(`Document status: ${result.document.reviewStatus}`);

  const score = result.document.review.score;

  console.log(
    `Score: ${score === null ? "unavailable" : (score * 100).toFixed(2) + "%"}`,
  );

  if (result.kind === "pdf" || result.kind === "image") {
    for (const page of result.document.pages) {
      console.log(`Page ${page.pageNumber}: ${page.reviewStatus}`);
    }
  }

  console.log(`Original file: ${saved.originalPath}`);

  if (saved.reviewRequestPath) {
    console.log(`Review request: ${saved.reviewRequestPath}`);
  }

  console.log(`Results file: ${saved.documentPath}`);

  if (accepted && indexExport) {
    console.log(`Accepted file: ${accepted.acceptedPath}`);
    console.log(`Sections: ${indexExport.input.sections.length}`);
    console.log(`Index input file: ${indexExport.outputPath}`);
    console.log("Prepared for indexing. No embedding request was made.");
  } else {
    console.log("Processing paused for human review.");
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  runFileCli().catch((error: unknown) => {
    console.error(
      error instanceof Error ? error.message : "File processing failed.",
    );

    if (
      typeof error === "object" &&
      error !== null &&
      "headers" in error &&
      error.headers instanceof Headers
    ) {
      for (const [name, value] of error.headers.entries()) {
        const key = name.toLowerCase();

        if (
          key === "retry-after" ||
          key === "retry-after-ms" ||
          key.includes("ratelimit") ||
          key === "x-request-id"
        ) {
          console.error(`${name}: ${value}`);
        }
      }
    }

    process.exitCode = 1;
  });
}

