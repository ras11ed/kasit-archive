# KASIT Archive — Document Processing

Document extraction, quality assessment, review, acceptance and approved-text handoff to RAG.

The current integration sends complete approved sections to Sara. Sara owns
chunking, embedding generation and indexing. Her selected model is
Xenova/multilingual-e5-small with 384-dimensional vectors in Neon VECTOR(384).
The processing code does not load this embedding model or configure vector dimensions.

Planned document-content analytics and business KPI calculations are owned by
Sara's component. This package supplies accepted text and source locations; it
does not implement those analytics. The current handoff stays unchanged.
Additional operational measurements, such as OCR duration or API consumption,
require a separately agreed telemetry contract with the backend.

## Setup

Use Node.js 24 and run commands inside ai/processing.

```powershell
npm.cmd ci
Copy-Item .env.example .env
```

Copy the environment example only when creating a new local configuration.
Set MISTRAL_API_KEY inside .env when OCR is required.

## Process one file

```powershell
npm.cmd run process -- "C:\path\document.pdf" unique-document-id
```

The file type is detected from its contents.

Supported processing paths:

- PDF: extract available text locally; request OCR for pages without text.
- Images: use Mistral OCR.
- DOCX: extract body, referenced headers, footers and tables locally; OCR embedded images and retain their source references.
- XLSX: extract worksheet cells, addresses, merges and formula metadata locally.
- CSV: extract UTF-8 records locally, retaining string values and record/cell references.

To request OCR for every PDF page:

```powershell
npm.cmd run process -- "C:\path\document.pdf" unique-document-id all_pages
```

OCR requests use the configured Mistral account and may incur charges.
DOCX without embedded images, XLSX and text-only PDF extraction do not require an API key. DOCX embedded images require an OCR provider.

## Review policy

The default threshold is 0.9.

OCR assessment uses the minimum available content-block average confidence.
A high page average cannot override a weak content block.
Policy ocr-block-min-average-v2 also requires review for unresolved
image regions or OCR image placeholders. A confident title or caption
does not prove that text inside a diagram was transcribed.
Existing saved v1 records remain readable; they are not reassessed automatically.

Mistral OCR requests include a BBOX annotation schema for visible text
inside figures. This adds vision annotation processing and may increase
usage costs. Raw OCR Markdown, raw annotations and figure coordinates
are retained. Annotation text is inserted at its image reference when
possible; otherwise its placement is explicitly recorded as page_end.
All figure annotation results require human review without an invented
numeric confidence score.

Missing confidence or missing scored table coverage requires human review.
Native extraction has no OCR confidence and therefore requires human review.

Confidence scores are model estimates, not guaranteed transcription accuracy.

A document requiring review pauses before acceptance and RAG export.
Its result folder contains the original, extracted review files and review-request.json.

Compare pending content against the saved original and correct the review files.
Do not edit reviewable-document.json or its recorded hashes.

DOCX native review content is HTML text. Embedded image OCR uses Markdown and its own confidence policy. Native text remains subject to human review.
XLSX review content is structured JSON; retain sheet identity and cell addresses.

## Complete human review

Only after comparing and correcting all pending units:

```powershell
npm.cmd run accept -- "results\document-UUID" "Reviewer name" --approve
```

Acceptance automatically saves index-input-UUID.json for the RAG handoff.
No embeddings are generated and no local chunks are created by this command.

Reviewer names are local audit metadata.
A backend integration must obtain reviewer identity from authenticated users.

## Output

Each processing run creates a separate results/document-UUID folder.

Main files:

- original.*: unchanged source bytes.
- document.json: extraction result.
- reviewable-document.json: review baseline.
- review-request.json: present when human review is required.
- quality-assessment.json: native extraction checks for new DOCX, XLSX and CSV runs.
- accepted-UUID.json: accepted content and approval provenance.
- index-input-UUID.json: documentId, fileName and approved text/location sections.

Automatically accepted documents proceed directly to accepted content and RAG export.

PDF sections retain page numbers. Image sections refer to the original image.
New native PDF units use plain_text, preserving literal angle brackets, asterisks
and other text symbols without interpreting them as Markdown. OCR content still
uses Markdown. Existing saved native PDF snapshots tagged as Markdown are not
silently migrated; reprocess the source to obtain the new plain-text behavior.
DOCX sections refer to the body, individual header/footer parts or embedded-image
locations, without invented physical page numbers. XLSX/CSV sections retain sheet
or table identity; their text includes record/row numbers and cell addresses.

Sections are not split according to a character target. Sara applies the embedding
model's token limit and chunking policy after receiving the sections.

For the RAG export, HTML/Markdown tables are serialized into text containing the
table caption, ordered rows/cells, header flags, merge spans and nested tables.
Cell values remain strings. This is a structural representation, not a rendered
table or a prediction of relationships between cells. Raw extracted/reviewed
table content remains in its source artifacts.
Footer text remains content unless a later explicit extraction policy separates it.

## RAG handoff and export recovery

The handoff contract in src/index-document-types.ts is:

```ts
interface IndexDocumentInput {
  documentId: string;
  fileName: string;
  sections: Array<{ text: string; location: string }>;
}
```

Use the backend's canonical documentId when processing a real upload. Test IDs in
local examples are not production database IDs. Do not send pending or raw OCR
content to indexing in place of accepted content.

processAndSaveFile(input, options, resultsRoot?) returns:

- result and saved: extraction and source/review artifacts.
- accepted: acceptance result, or null while human review is pending.
- indexExport: { input, outputPath }, or null while human review is pending.

After a pending document is reviewed, completeStoredReview(folder, approval)
returns { accepted, acceptedPath, indexExport }. The backend must derive the
reviewer identity from its authenticated user and explicitly approve the review.
Pass indexExport.input to Sara's actual indexing function. Its successful result
and database persistence must be verified before the backend marks the document
indexed. The processing package does not call that function or update Neon.

The previous automatic bundle return and fourth chunk-target argument on
processAndSaveFile have been replaced by indexExport and the three-argument API.
Update any external callers accordingly.

To export an existing accepted document, or recover if export failed after
acceptance was saved:

```powershell
npm.cmd run export:index -- "results\document-UUID\accepted-UUID.json"
```

This verifies the original bytes, review baseline, accepted content and completed
human review record before writing a new export. It does not repeat OCR, change
the original, generate embeddings or call an external API. Keep the accepted file
with its original and review artifacts; copying only the accepted JSON is insufficient.
If export failed after acceptance, resume with this command rather than approving
the same completed review again.

## Chunking ownership

This package exports complete approved sections. Chunking, overlap, embedding
generation and indexing are handled by Sara's component. Local chunk commands,
writers and readers have been removed from this package. Historical chunk files
may remain in older result folders; the current handoff does not consume them.

## Current coverage limits

- DOCX extraction does not calculate physical page numbers. Shared header/footer parts are extracted once.
- Embedded DOCX images use the supported single-frame raster image formats. Unsupported images or OCR failures stop processing instead of silently dropping image content.
- XLSX images and charts are not extracted.
- Excel formulas are not recalculated; existing cached results are retained.
- Legacy DOC/XLS are not supported.
- Multi-frame images and BMP input are not supported by the current image-processing path.
- Parsed HTML must be sanitized separately before rendering in a browser UI.
- Embedding generation, vector storage, retrieval and backend/UI integration are separate work.

Check coverage metadata before treating extracted content as complete.

## Verification

```powershell
npm.cmd run check
npm.cmd audit
```

Automated tests use generated documents and offline OCR substitutes.
They do not establish OCR accuracy for real university records.

## Git

Commit source files, tests, documentation, package.json and package-lock.json.
Keep API keys, originals, generated results, node_modules and Python environments out of Git.

## CSV support

CSV uses the same process, review, accept and export commands.
Input must have a .csv name and valid UTF-8 text.
Known non-CSV formats renamed to .csv are rejected.
The CSV parser validates quoting and consistent column counts.

All values remain strings. Leading zeros and date-like strings are preserved.
The first record is retained; it is not automatically treated as a header.
Blank lines are skipped. A quoted field can contain multiple lines.
rowNumbers refer to parsed records, not physical text-file line numbers.
Cell addresses are normalized record/column coordinates.

The default delimiter is comma.
PROCESSING_CSV_DELIMITER supports comma, semicolon, pipe or the word tab.
CSV shares the configured XLSX row, column and cell limits.
Records are limited to 1000000 characters by the reader.

CSV has no OCR confidence and therefore requires human review.
Edit csv-review.json while retaining table identity and cell coordinates.
Accepted CSV content uses csv_table references and csv_row content blocks.
The RAG export includes those cell references and values in section text.

## Native extraction quality reports

New DOCX, XLSX and CSV processing runs save quality-assessment.json.
document.json references it through qualityAssessmentFile.
saveProcessingResult also returns qualityAssessmentPath, or null for processing
paths that do not produce this report.

The report contains:

- policyVersion and scope: identify the checks used and their extraction scope.
- sourceSha256: links the report to the original source bytes.
- checks: each check has an ID, description and passed, failed or not_checked status.
- passedChecks and totalChecks: summarize the recorded checks.
- qualityScorePercent: the percentage of recorded checks passed, from 0 to 100.
  It is null if any check is not_checked or there are no checks.
- calibrated=false, automaticAcceptanceAllowed=false and requiresHumanReview=true.

qualityScorePercent is not transcription accuracy, an error probability or OCR
confidence. OCR review scores remain separate and use a scale from 0 to 1.
The OCR threshold of 0.9 is not applied to this quality score.
Even 100% successful quality checks do not automatically accept native content.

### DOCX checks

The checker reads XML from the original DOCX package and compares extracted
body, header and footer text after normalizing whitespace. It checks referenced
header/footer parts, simple table structure, image-reference OCR coverage and
reader warnings.

Image-reference coverage only confirms that corresponding OCR results are
recorded; it does not establish the accuracy of text inside images. Pending image
OCR issues are reported separately.

Complex content such as merged table cells, fields, equations, tracked changes
or embedded objects is not fully verified by these checks. Detected unverified
content produces not_checked and a null qualityScorePercent. A formatting warning
can also lower the check pass rate without proving that text was lost.

These checks do not verify physical page layout or the factual correctness of
the document's contents.

### XLSX and CSV checks

The checker compares stored extraction values and structure against another
read of the original using the same reader libraries. Comparisons include cell
addresses, string values, leading zeros and relevant worksheet/merge metadata.
This verifies consistency, not the independent correctness of the libraries.

XLSX checks also flag missing cached formula results and unassessed visual parts.
Formulas are not recalculated, and their calculations are not verified. Images
and charts are not converted into extracted visual content by these checks.

### Report lifecycle

Reports describe the original extraction and are not recalculated after human
corrections. Existing saved results are not updated automatically.

The standalone local preview can display and download these reports for new
DOCX, XLSX and CSV results. That preview is separate from this package and is
not the authenticated application UI.

Before considering automatic acceptance based on a new quality policy, evaluate
it against representative reviewed documents and calibrate the decision rule.
No such calibrated probability model is included in this package.

## Empty OCR table content

For an OCR table with a valid ID, supported Markdown format and exactly one
matching source reference, empty or whitespace-only content is replaced with
a visible review warning. Surrounding text and raw table data are retained.

Such content requires human review even when the OCR block and page scores are
high. This behavior does not recover the missing table content or silently
approve it.

Invalid table IDs, unsupported formats and missing or repeated references remain
errors. Tests cover empty and whitespace-only content, a valid scored table,
a missing ID and a missing reference.
