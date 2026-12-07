import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import {
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { processFile } from "../src/process-file.js";
import { saveProcessingResult } from "../src/save-processing-result.js";
import { completeStoredReview, runAcceptanceCli } from "../src/accept-document-cli.js";
import { exportIndexDocument } from "../src/export-index-document-cli.js";

async function samplePackage(context: TestContext) {
  const root = await mkdtemp(
    join(tmpdir(), "kasit-index-export-"),
  );

  context.after(() =>
    rm(root, { recursive: true, force: true }),
  );

  const data = Buffer.from(
    [
      "record,name,value",
      "00123,عبد الكريم,0",
      "00007,سارة,1250.50",
    ].join("\n"),
    "utf8",
  );

  const result = await processFile(
    {
      documentId: "index-export-test",
      fileName: "records.csv",
      data,
    },
    {
      limits: {
        maxFileBytes: 1000000,
        maxPages: 10,
        maxImagePixels: 1024,
        docx: {
          maxImages: 10,
          maxTotalImageBytes: 1000000,
        },
        xlsx: {
          maxSheets: 10,
          maxRowsPerSheet: 100,
          maxColumnsPerSheet: 20,
          maxCells: 1000,
        },
      },
      csvDelimiter: ",",
    },
  );

  const saved = await saveProcessingResult(
    result,
    data,
    root,
  );

  return { data, saved };
}

async function acceptedPackage(context: TestContext) {
  const sample = await samplePackage(context);

  const acceptance = await completeStoredReview(
    sample.saved.outputDirectory,
    { reviewerName: "Test reviewer" },
  );

  return {
    ...sample,
    acceptedPath: acceptance.acceptedPath,
  };
}

test(
  "exports approved CSV with source references and zero values",
  async context => {
    const sample = await acceptedPackage(context);
    const output = await exportIndexDocument(
      sample.acceptedPath,
    );

    assert.deepEqual(
      Object.keys(output.input).sort(),
      ["documentId", "fileName", "sections"],
    );

    assert.equal(
      output.input.documentId,
      "index-export-test",
    );

    assert.equal(output.input.fileName, "records.csv");
    assert.equal(output.input.sections.length, 1);

    const section = output.input.sections[0];

    assert.match(section.location, /CSV/);
    assert.match(section.text, /A2: "00123"/);
    assert.match(section.text, /C2: "0"/);
    assert.match(section.text, /00007/);
    assert.match(section.text, /عبد الكريم/);

    const stored = JSON.parse(
      await readFile(output.outputPath, "utf8"),
    );

    assert.deepEqual(stored, output.input);

    assert.deepEqual(
      await readFile(sample.saved.originalPath),
      sample.data,
    );
  },
);

test("accept command prepares index input without creating local chunks", async context => {
  const { saved } = await samplePackage(context);
  context.mock.method(console, "log", () => {});

  await runAcceptanceCli([saved.outputDirectory, "Test reviewer", "--approve"]);

  const files = await readdir(saved.outputDirectory);
  const exports = files.filter(name => name.startsWith("index-input-"));
  assert.equal(exports.length, 1);
  assert.equal(files.some(name => name.startsWith("chunks-")), false);
  const input = JSON.parse(await readFile(join(saved.outputDirectory, exports[0]), "utf8"));
  assert.equal(input.documentId, "index-export-test");
  assert.match(input.sections[0].text, /A2: "00123"/);
});

test(
  "rejects pending content without creating an export",
  async context => {
    const { saved } = await samplePackage(context);

    await assert.rejects(
      exportIndexDocument(saved.reviewablePath),
    );

    const files = await readdir(saved.outputDirectory);

    assert.equal(
      files.some(name => name.startsWith("index-input-")),
      false,
    );
  },
);

test(
  "rejects an original changed after approval",
  async context => {
    const sample = await acceptedPackage(context);

    await writeFile(
      sample.saved.originalPath,
      "changed original",
      "utf8",
    );

    await assert.rejects(
      exportIndexDocument(sample.acceptedPath),
      /Stored original changed/,
    );
  },
);

test(
  "rejects accepted text that no longer matches its hash",
  async context => {
    const sample = await acceptedPackage(context);

    const accepted = JSON.parse(
      await readFile(sample.acceptedPath, "utf8"),
    );

    accepted.units[0].content += " ";

    await writeFile(
      sample.acceptedPath,
      JSON.stringify(accepted),
      "utf8",
    );

    await assert.rejects(
      exportIndexDocument(sample.acceptedPath),
      /does not match its reviewable source/,
    );
  },
);

test(
  "rejects a changed reviewable snapshot",
  async context => {
    const sample = await acceptedPackage(context);

    const snapshot = await readFile(
      sample.saved.reviewablePath,
      "utf8",
    );

    await writeFile(
      sample.saved.reviewablePath,
      snapshot + "\n",
      "utf8",
    );

    await assert.rejects(
      exportIndexDocument(sample.acceptedPath),
      /Reviewable snapshot changed/,
    );
  },
);

test(
  "requires the human review request to remain completed",
  async context => {
    const sample = await acceptedPackage(context);
    const requestPath = sample.saved.reviewRequestPath;

    assert.ok(requestPath);

    const request = JSON.parse(
      await readFile(requestPath, "utf8"),
    );

    request.status = "open";

    await writeFile(
      requestPath,
      JSON.stringify(request),
      "utf8",
    );

    await assert.rejects(
      exportIndexDocument(sample.acceptedPath),
      /Human review request does not match acceptance/,
    );
  },
);
