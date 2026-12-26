export const TABLE_PREFIX = "جدول — caption عنوان الجدول، وrows صفوف الخلايا بالترتيب الأصلي:";

export interface DocumentSection {
  text: string;
  location: string;
}

export interface IndexDocumentInput {
  documentId: string;
  fileName: string;
  sections: DocumentSection[];
}

export interface IndexDocumentResult {
  documentId: string;
  status: "indexed";
  chunksCount: number;
}