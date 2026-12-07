# Document processing contract

The maintained processing contract and operating instructions are in:

[ai/processing/README.md](../ai/processing/README.md)

The processing entry point is src/process-and-save.ts.
The command-line entry point is src/process-file-cli.ts.

## Current RAG handoff

Abdel Karim's processing component extracts content, assesses review needs,
preserves the original and source references, and prepares approved text.
Sara owns chunking, embeddings and indexing. Her current selected model is
Xenova/multilingual-e5-small, producing 384-dimensional vectors for Neon VECTOR(384).
This is RAG configuration; the processing component does not implement that model.

Sara also owns the planned document-content analytics and business KPI calculations.
They consume the approved content and its references; no additional KPI fields
are currently required in IndexDocumentInput. The processing package does not
implement an analytics engine or structured business-metadata extraction.
Operational telemetry beyond existing processing artifacts requires a separate
agreement with the backend, rather than assumptions about available measurements.

The shared types are in ai/processing/src/index-document-types.ts:

```ts
interface IndexDocumentInput {
  documentId: string;
  fileName: string;
  sections: Array<{ text: string; location: string }>;
}
```

documentId comes from the backend. Sections contain final accepted/corrected text,
not pending extraction. PDF locations are actual page numbers; Word locations
identify body/part/image sources without invented physical pages. Spreadsheet
and CSV text retains cell references and string values. Tables are represented
as text with caption, ordered cells, merge spans and nested tables.

## Processing and review lifecycle

processAndSaveFile(input, options, resultsRoot?) returns result, saved, accepted
and indexExport. Pending human review yields accepted=null and indexExport=null.
Automatic acceptance writes index-input-UUID.json and returns indexExport.input.
completeStoredReview(folder, approval) completes reviewed content and also returns
its indexExport. The backend must supply the authenticated reviewer identity.

For an existing accepted file, use export:index or exportIndexDocument(path).
It verifies the source and saved acceptance before producing the same contract.
Export can be retried without repeating OCR if acceptance succeeded but export failed.

Processing exports complete approved sections; Sara owns their splitting and
embedding. The old local chunk command, writers and readers have been removed.
Old bundle return values and the processAndSaveFile fourth chunk-target argument
are obsolete. Historical chunk artifacts are not part of the current handoff.
New native PDF units use plain_text so literal text symbols are preserved;
OCR Markdown continues to be interpreted as Markdown. Existing saved snapshots
are not automatically migrated.

## Integration boundary

The backend passes indexExport.input to Sara's actual indexing function and must
wait for confirmed persistence before setting its indexed database status.
This package does not generate vectors, write to Neon, implement a job queue,
enforce application authentication or call the RAG service. Source hashes and
local reviewer names are audit/integrity metadata, not a substitute for those controls.

The embedding model has been reported tested by Sara. End-to-end shared testing
of indexing, storage, questions, retrieval and citations remains an integration task.
