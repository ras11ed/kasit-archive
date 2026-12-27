// النص القادم من جزء OCR
export interface DocumentSection {
  text: string;
  location: string; // مثال: "صفحة 3"
}

// مدخلات فهرسة الوثيقة
export interface IndexDocumentInput {
  documentId: string; // UUID يرسله الـbackend
  fileName: string;
  sections: DocumentSection[];
}

// نتيجة الفهرسة الناجحة
export interface IndexDocumentResult {
  documentId: string;
  status: "indexed";
  chunksCount: number;
}

// مدخلات السؤال
export interface AskInput {
  question: string;
  /** Current question without previous conversation; set by the worker. */
  currentQuestion?: string;

  // ملفات مسموحة يحددها الـbackend.
  // القائمة الفارغة لا تسمح بالبحث في أي ملف.
  documentIds: string[];
}

// مصدر استُخدم في الإجابة
export interface AnswerSource {
  reference: number; // يطابق المرجع في الإجابة، مثل [1]
  documentId: string;
  fileName: string;
  location: string;
  text: string;
}

// نتيجة السؤال
export interface AskResult {
  status: "answered" | "insufficient_evidence";
  answer: string;
  sources: AnswerSource[];
}