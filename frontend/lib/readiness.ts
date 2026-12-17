// No estimate when there is no checklist. Never round an incomplete set up to 100%.
export function percent(items: { sources: unknown[] }[]) {
  if (!items.length) return "—";
  const complete = items.filter((i) => i.sources.length > 0).length;
  return Math.floor((100 * complete) / items.length) + "%";
}

export function readinessIntent(text: string) {
  const q = text
    .normalize("NFKD")
    .replace(/[\u064b-\u065f\u0640]/g, "")
    .replace(/\s+/g, " ")
    .toLowerCase();
  const gaps = /ناقص|نواقص|مفقود|missing|gaps/.test(q);
  const evidence = /ادل[ةه]|متطلبات|شواهد|evidence/.test(q);
  const quality = /اعتماد|جود[ةه]|accreditation|quality/.test(q);
  const ready = /جاهزي[ةه]|اكتمال|readiness|coverage/.test(q);
  if (
    (ready && (quality || evidence || /البرامج|الاقسام|الكلي[ةه]/.test(q))) ||
    (quality && (gaps || evidence)) ||
    (gaps && evidence) ||
    /تقرير الجاهزي[ةه]|readiness report/.test(q)
  )
    return gaps ? "missing" : "report";
  return null;
}
