import type { IndexDocumentInput } from "./types";

interface AcceptedOcrDocument {
  schemaVersion: number;
  documentId: string;
  fileKind: string;
  status: string;
  source: {
    fileName: string;
  };
  units: {
    content: string;
    reference: {
      kind: string;
      pageNumber: number;
    };
  }[];
}

export function fromAcceptedOcr(
  input: unknown
): IndexDocumentInput {
  const data = input as AcceptedOcrDocument;

  const uuidPattern =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  if (
    !data ||
    data.schemaVersion !== 1 ||
    data.status !== "accepted" ||
    data.fileKind !== "pdf" ||
    typeof data.documentId !== "string" ||
    !uuidPattern.test(data.documentId) ||
    typeof data.source?.fileName !== "string" ||
    !data.source.fileName.trim() ||
    !Array.isArray(data.units) ||
    data.units.length === 0
  ) {
    throw new Error("الملف ليس ناتج OCR مقبولًا بالصيغة المدعومة.");
  }

  const sections = data.units.map(unit => {
    if (
      typeof unit?.content !== "string" ||
      !unit.content.trim() ||
      unit.reference?.kind !== "pdf_page" ||
      !Number.isInteger(unit.reference.pageNumber) ||
      unit.reference.pageNumber < 1
    ) {
      throw new Error("إحدى الصفحات لا تحتوي نصًا أو رقم صفحة صالحًا.");
    }

    return {
      text: unit.content,
      location: `صفحة ${unit.reference.pageNumber}`,
    };
  });

  return {
    documentId: data.documentId,
    fileName: data.source.fileName,
    sections,
  };
}