import {
  processFile,
  type FileInput,
  type FileProcessingOptions,
} from "./process-file.js";
import { saveProcessingResult } from "./save-processing-result.js";
import { completeStoredReview } from "./accept-document-cli.js";

export async function processAndSaveFile(
  input: FileInput,
  options: FileProcessingOptions,
  resultsRoot?: string,
) {
  const result = await processFile(input, options);

  const saved = await saveProcessingResult(
    result,
    input.data,
    resultsRoot,
  );

  if (result.document.reviewStatus === "pending_review") {
    return {
      result,
      saved,
      accepted: null,
      indexExport: null,
    };
  }

  const accepted = await completeStoredReview(
    saved.outputDirectory,
  );

  return {
    result,
    saved,
    accepted,
    indexExport: accepted.indexExport,
  };
}
