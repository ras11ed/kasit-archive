# Document processing contract

The maintained processing contract and operating instructions are in:

[ai/processing/README.md](../ai/processing/README.md)

The processing entry point is src/process-and-save.ts.
The command-line entry point is src/process-file-cli.ts.

## Current RAG handoff

Abdel Karim's processing component extracts content, assesses review needs,
preserves the original and source references, and prepares approved text.
The approved sections are prepared for Sara's RAG integration. Chunking,
embedding generation and indexing are outside this processing package. It does
not choose or configure an embedding model, vector dimensions or vector storage.

No additional KPI fields are currently required in IndexDocumentInput. Optional reviewed table-fact
utilities exist in the processing package, but require explicit caller mappings;
they do not infer business meanings or change the RAG handoff.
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
New processing requires human review, even for high-confidence OCR. Older saved
automatic approvals remain readable under their original policy.
completeStoredReview(folder, approval) completes reviewed content and also returns
its indexExport. The backend must supply the authenticated reviewer identity.

For an existing accepted file, use export:index or exportIndexDocument(path).
It verifies the source and saved acceptance before producing the same contract.
Export can be retried without repeating OCR if acceptance succeeded but export failed.

Processing exports complete approved sections; Sara owns their splitting and
embedding. The old local chunk command, writers and readers have been removed.
Old bundle return values and the processAndSaveFile fourth chunk-target argument
are obsolete. Historical chunk artifacts are not part of the current handoff.
Native PDF pages without table drafts use plain_text. Pages with native table
drafts use escaped HTML in Markdown; those draft structures remain heuristic.
OCR Markdown includes materialized HTML tables. Existing saved snapshots are not
automatically migrated.

## PDF modes and cell review

Pass `ocrMode: "native_only"` for native PDF extraction with no provider call or
silent OCR fallback. `all_pages` requests OCR for every page, including selectable
text. `missing_text` retains the legacy automatic behavior. The CLI defaults to
`native_only`; the optional processFile API mode still defaults to `missing_text`
for compatibility. These options apply to PDFs, not other file types.

`readReviewTables(unit, draftContent?)` returns table grids, source references,
review issues and a draft hash. `editReviewTableCell(unit, draftContent, edit)`
returns a new draft string; it never mutates or saves the review baseline.
Edits require a matching draft hash and one-based table-grid origin coordinates.
Merged coverage, ambiguous or incomplete structures, nested tables and implicit
HTML cell boundaries cannot be edited through this API. The caller must expose
those cases for structural review instead of guessing.

`editReviewTableStructure()` supports explicit row/column insertion and deletion,
merge with reviewer-supplied text, split, header type changes and missing-cell
repair. It rewrites only the selected table, preserves surviving cell content,
and leaves page references and the immutable baseline unchanged. A split does
not duplicate values. Axis deletions intentionally remove the chosen cells.
Missing-cell repairs can be saved as incomplete drafts; approval requires the
actual corrected structure to pass `validateReviewedTables()`. Overlapping or
unrecoverable markup, nested-table edits and column-definition changes still
require separate review. UI undo history is not part of the processing contract.

New approvals validate tables before acceptance. Reading old accepted artifacts
replays their recorded provenance without retroactively applying the new table
policy; existing source/hash checks remain in force.

Header repair uses the same structural-edit API with `kind: "replace_headers"`.
Known origin cells remain editable when there are uncovered slots elsewhere;
`editable=true` does not grant approval. Gaps stay in `issues` and must be repaired
before acceptance. Missing repeated header cells produce a separate warning and
do not hide header repair. No continuation layout is copied from another page.
`headerReview` in the table view supplies column samples and existing label paths.
The submitted paths must match the identified header-row count and existing data
width. Only header-row content is replaced; data-row source remains byte-for-byte
unchanged. An interface must keep its proposed layout outside the actual draft
until application and require a decision for any displaced labels. The canonical
`IndexDocumentInput` contract and Sara's integration remain unchanged.

Generated native-table suggestions live in review-unit `regions` metadata.
Unknown target columns stay null; inferred parents do not replace header text.
Unplaced original text remains content with separate placement diagnostics.
Unapplied metadata is not copied into accepted text or index-input sections.

The caller saves the returned draft in the unit's review file, then invokes
completeStoredReview after human approval. Authenticated reviewer identity,
draft persistence and UI rendering belong to the integrating application.
The separate local portal is a test harness and is not a package dependency.

## Integration boundary

The backend passes indexExport.input to Sara's actual indexing function and must
wait for confirmed persistence before setting its indexed database status.
This package does not generate vectors, write to a vector database, implement a job queue,
enforce application authentication or call the RAG service. Source hashes and
local reviewer names are audit/integrity metadata, not a substitute for those controls.

End-to-end shared testing of indexing, storage, questions, retrieval and citations
remains an integration task.
