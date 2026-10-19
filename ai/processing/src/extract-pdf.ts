import { getDocument, version } from "pdfjs-dist/legacy/build/pdf.mjs";
import { fileURLToPath } from "node:url";

export interface PageResult {
  documentId: string;
  pageNumber: number;
  extractionMethod: "native_pdf";
  text: string;
  reviewStatus: "pending_review";
  flags: ("no_text_extracted" | "extraction_failed")[];
  error: "PAGE_EXTRACTION_FAILED" | null;
}

// This is a local prototype format, not the shared database/API contract.
export async function extractPdf(data: Uint8Array, documentId: string) {
  if (!documentId.trim()) throw new Error("documentId must not be empty.");
  const task = getDocument({
    data,
    useSystemFonts: true,
    verbosity: 0,
standardFontDataUrl: fileURLToPath(
  new URL("../node_modules/pdfjs-dist/standard_fonts/", import.meta.url)
).replaceAll("\\", "/"),
  });

  try {
    const pdf = await task.promise;
    const pages: PageResult[] = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const result: PageResult = {
        documentId, pageNumber, extractionMethod: "native_pdf", text: "",
        reviewStatus: "pending_review", flags: [], error: null,
      };
      try {
        const page = await pdf.getPage(pageNumber);
        try {
          const content = await page.getTextContent();
          result.text = content.items.map((item) =>
            "str" in item ? item.str + (item.hasEOL ? "\n" : " ") : ""
          ).join("").trim();
          if (!result.text) result.flags.push("no_text_extracted");
        } finally {
          page.cleanup();
        }
      } catch {
        result.flags.push("extraction_failed");
        result.error = "PAGE_EXTRACTION_FAILED";
      }
      pages.push(result);
    }
    return { schemaVersion: 1, documentId, parser: { name: "pdfjs-dist", version }, pageCount: pdf.numPages, pages };
  } finally {
    await task.destroy();
  }
}
