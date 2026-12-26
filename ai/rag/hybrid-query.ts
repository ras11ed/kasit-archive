/** Bounded Arabic/English keyword candidates for lexical evidence retrieval.
 * Strip common orthographic differences, but do not change the user's query
 * for semantic embedding. All terms are passed to SQL as values.
 */
export function lexicalTerms(question: string): string[] {
  const normalized = question.toLowerCase()
    .replace(/[أإآٱ]/gu, "ا")
    .replace(/ى/gu, "ي")
    .replace(/ة/gu, "ه")
    .replace(/ؤ/gu, "و")
    .replace(/ئ/gu, "ي")
    .replace(/[ًٌٍَُِّْـٰ]/gu, "")
    .replace(/[٠-٩]/gu, digit => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/gu, digit => String(digit.charCodeAt(0) - 0x06f0));
  const stop = new Set([
    "من", "مين", "ما", "ماذا", "متى", "اين", "وين", "كيف", "كم", "هل", "هو", "هي",
    "في", "عن", "علي", "الي", "هذا", "هذه", "ذلك", "تلك", "التي", "الذي", "المستند",
    "الوثيقه", "الملف", "المستندات", "الوثائق", "الملفات", "جميع", "كل", "الارشيف",
    "لخص", "لخصلي", "اعطيني", "اعطني", "احكيلي", "بدي", "ممكن", "اذكر", "حسب", "يرجي",
    "the", "a", "an", "is", "are", "of", "in", "on", "to", "for", "and", "or", "what",
    "who", "how", "where", "when", "which", "was", "were", "this", "that", "all",
    "document", "documents", "file", "files", "archive", "summarize", "please",
  ]);
  return [...new Set((normalized.match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter(word => word.length >= 2 && !stop.has(word))
    .map(word => /^ال[\u0600-\u06ff]{3,}$/u.test(word) ? word.slice(2) : word))]
    .slice(0, 12);
}

/** Search the standalone, informative question rather than unrelated history.
 * Short or ambiguous follow-ups still keep conversation context.
 */
export function fallbackSearchQuery(conversation: string, currentQuestion?: string): string {
  return currentQuestion && lexicalTerms(currentQuestion).length >= 2 ? currentQuestion : conversation;
}
