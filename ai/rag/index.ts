// فهرسة النص القادم من OCR.
export { indexDocument } from "./index-document";

// RAG بمسار بحث مباشر.
export { ask } from "./ask";

// وكيل يختار استعلام البحث ويستخدم الأداة.
export { runAgent } from "./agent";

// عقد البيانات المشترك مع الفريق.
export type {
  DocumentSection,
  IndexDocumentInput,
  IndexDocumentResult,
  AskInput,
  AskResult,
  AnswerSource,
} from "./types";

export type { AgentResult } from "./agent";