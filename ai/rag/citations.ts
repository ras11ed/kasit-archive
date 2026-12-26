/** Canonicalize supported numeric citation syntax without adding any references.
 * All cited numbers must exactly match the model's list of retrieved sources.
 */
export function normalizeCitations(answer: string, references: readonly unknown[]): string {
  const expected = new Set(references);
  const cited = new Set<number>();
  const canonical = answer.replace(
    /\[\s*([0-9٠-٩۰-۹]+(?:\s*[,،]\s*[0-9٠-٩۰-۹]+)*)\s*\]/gu,
    (_match, group: string) => group.split(/[,،]/u).map(value => {
      const ascii = value.trim()
        .replace(/[٠-٩]/gu, digit => String(digit.charCodeAt(0) - 0x0660))
        .replace(/[۰-۹]/gu, digit => String(digit.charCodeAt(0) - 0x06f0));
      const reference = Number(ascii);
      if (!Number.isSafeInteger(reference) || reference < 1 || !expected.has(reference)) {
        throw new Error("المراجع داخل الإجابة غير متطابقة.");
      }
      cited.add(reference);
      return "[" + reference + "]";
    }).join(" "),
  );
  if (cited.size === 0 || [...expected].some(reference => typeof reference !== "number" || !cited.has(reference))) {
    throw new Error("المراجع داخل الإجابة غير متطابقة.");
  }
  return canonical;
}
