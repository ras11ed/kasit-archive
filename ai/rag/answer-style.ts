/** Presentation instructions shared by both evidence-based answer paths. */
export const answerStyle = `
قدّم إجابة مباشرة وموجزة بلغة السؤال، بجملة مكتملة ومفهومة لا رقمًا مجردًا.
في الأسئلة الرقمية، اذكر ما يمثله الرقم والوحدة أو الفئة والتخصص والمرحلة والفترة إذا كانت معتمدة في الدليل وذات صلة بالسؤال.
لا تضف أي سنة أو وحدة أو تفصيل غير مثبت في الدليل، ولا تغيّر القيمة أو دقتها أثناء الصياغة.
For numerical questions, use a complete sentence stating what the value represents, with its source citation. Include the time period or unit only when supported by the evidence.
`;

// Give bare, cited scalar answers a readable sentence without another model call.
// Only call after validating citations. Preserve every digit and reference.
export function presentNumericAnswer(answer: string, question: string): string {
  const match = answer.trim().match(/^((?:\*\*)?[+\-−]?[0-9٠-٩۰-۹]+(?:[.,،٬٫][0-9٠-٩۰-۹]+)*(?:\s*[%٪])?(?:\*\*)?)\s*((?:\[\d+\]\s*)+)[.!؟?]?$/u);
  if (!match) return answer;
  const [, value, references] = match;
  const citations = references.trim();
  const text = question.trim().replace(/[؟?]+$/u, "").trim();
  if (/\p{Script=Arabic}/u.test(text)) {
    const subject = text.match(/^(?:كم(?:\s+هو)?\s+عدد|ما\s+(?:هو\s+)?عدد)\s+(.+)$/u)?.[1];
    // Reuse just the requested subject; never infer a unit, year or source.
    if (subject && /^[\p{L}\p{M}\p{N}\s\-–/]+$/u.test(subject) && !/\n/u.test(subject) && !/[%٪]$/u.test(value.replace(/\*\*/g, ""))) {
      return 'بحسب المصدر، عدد ' + subject.trim() + ' هو ' + value + ' ' + citations + '.';
    }
    return 'بحسب المصدر، الإجابة هي ' + value + ' ' + citations + '.';
  }
  return 'According to the cited source, the answer is ' + value + ' ' + citations + '.';
}
