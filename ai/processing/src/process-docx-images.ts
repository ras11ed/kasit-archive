import { createHash } from "node:crypto";
import { load } from "cheerio";
import type { extractDocx } from "./extract-docx.js";
import {
  processImageDocument,
  type ImageProcessingOptions,
} from "./process-image.js";

type ExtractedDocx = Awaited<ReturnType<typeof extractDocx>>;
type ImageDocument = Awaited<ReturnType<typeof processImageDocument>>;
type ImagePage = ImageDocument["pages"][number];

export interface DocxImageLocation {
  parentUnitId: string;
  sourcePart: string;
  imageIndex: number;
}

export interface ProcessedDocxImage {
  unitId: string;
  imageId: string;
  sourceSha256: string;
  policyVersion: ImageDocument["review"]["policyVersion"];
  location: DocxImageLocation;
  ocr: Omit<
    ImagePage,
    "documentId" | "pageNumber" | "reviewAssessment"
  > & {
    reviewAssessment: Omit<
      ImagePage["reviewAssessment"],
      "pageNumber"
    >;
  };
}

export async function processDocxImages(
  input: Pick<
    ExtractedDocx,
    "documentId" | "html" | "parts" | "images"
  >,
  options: ImageProcessingOptions,
): Promise<ProcessedDocxImage[]> {
  if (!input.documentId.trim()) {
    throw new Error("Document ID is required.");
  }

  if (input.images.length === 0) {
    return [];
  }

  if (!options.ocrProvider?.name.trim()) {
    throw new Error(
      "An OCR provider is required for embedded DOCX images.",
    );
  }

  const images = new Map<
    string,
    ExtractedDocx["images"][number]
  >();

  const locations = new Map<string, DocxImageLocation[]>();

  for (const image of input.images) {
    if (
      !/^docx-image-[1-9]\d*$/.test(image.imageId) ||
      images.has(image.imageId)
    ) {
      throw new Error("Invalid or duplicate DOCX image ID.");
    }

    images.set(image.imageId, image);
    locations.set(image.imageId, []);
  }

  const parents = [
    {
      parentUnitId: "document-body",
      sourcePart: "word/document.xml",
      html: input.html,
    },
    ...input.parts.map(part => ({
      parentUnitId: part.partId,
      sourcePart: part.sourcePart,
      html: part.html,
    })),
  ];

  for (const parent of parents) {
    const $ = load(parent.html, {}, false);

    $("img").each((index, element) => {
      const source = $(element).attr("src") ?? "";
      const prefix = "archive-image:";

      if (!source.startsWith(prefix)) {
        throw new Error(
          "DOCX image is missing its saved asset reference.",
        );
      }

      const imageId = source.slice(prefix.length);
      const references = locations.get(imageId);

      if (!references) {
        throw new Error(
          "DOCX content references an unknown image: " + imageId,
        );
      }

      references.push({
        parentUnitId: parent.parentUnitId,
        sourcePart: parent.sourcePart,
        imageIndex: index + 1,
      });
    });
  }

  for (const imageId of images.keys()) {
    if (locations.get(imageId)!.length === 0) {
      throw new Error(
        "DOCX image has no source location: " + imageId,
      );
    }
  }

  const cache = new Map<string, ImageDocument>();
  const output: ProcessedDocxImage[] = [];

  for (const image of images.values()) {
    const sourceSha256 = createHash("sha256")
      .update(image.data)
      .digest("hex");

    let document = cache.get(sourceSha256);

    if (!document) {
      document = await processImageDocument(
        {
          documentId: input.documentId,
          fileName: image.imageId,
          data: image.data,
        },
        options,
      );

      cache.set(sourceSha256, document);
    }

    const page = document.pages[0];

    if (!page) {
      throw new Error(
        "Missing OCR result for DOCX image: " + image.imageId,
      );
    }

    const {
      documentId: _documentId,
      pageNumber: _pageNumber,
      reviewAssessment,
      ...content
    } = page;

    const {
      pageNumber: _assessmentPageNumber,
      ...assessment
    } = reviewAssessment;

    for (const [index, location] of
      locations.get(image.imageId)!.entries()) {
      output.push({
        unitId: image.imageId + "-occurrence-" + (index + 1),
        imageId: image.imageId,
        sourceSha256,
        policyVersion: document.review.policyVersion,
        location: { ...location },
        ocr: {
          ...content,
          reviewAssessment: assessment,
        },
      });
    }
  }

  return output;
}
