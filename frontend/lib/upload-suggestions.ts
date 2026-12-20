function normalizeDigits(value: string) {
  return value.normalize("NFKC")
    .replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/[٠-٩۰-۹]/g, digit => String(digit.charCodeAt(0) & 15));
}

// Empty is optional. Null means invalid. Never infer the reporting period from a single year.
export function academicYear(value: string): string | null {
  const text = normalizeDigits(value).trim();
  if (!text) return "";
  const pair = text.match(/^(20\d{2})\s*[-/‐‑–—−]\s*(20\d{2})$/);
  if (!pair || Math.abs(Number(pair[1]) - Number(pair[2])) !== 1) return null;
  return [pair[1], pair[2]].sort().join("-");
}

export function filenameYear(name: string): string {
  const ranges = normalizeDigits(name).match(/(?<!\d)20\d{2}(?:\s*[-/‐‑–—−_]\s*|\s+)20\d{2}(?!\d)/g);
  if (ranges?.length !== 1) return "";
  return academicYear(ranges[0].slice(0, 4) + "-" + ranges[0].slice(-4)) ?? "";
}

export function suggestions(name: string) {
  const s = name.normalize("NFKC").replace(/[_-]/g, " ");
  const rules = [
    [/تسكين.*مؤهل|قرار التسكين/i, "قرار تسكين مؤهل"],
    [/نسب (?:ال)?[اإ]دماج/i, "قرار تعديل نسب الإدماج"],
    [/الرؤية والرسالة/i, "اعتماد الرؤية والرسالة والقيم والغايات"],
    [/الخبراء.*استضاف|استضاف.*خبراء/i, "استضافة خبراء"],
    [/[أا]عداد (?:ال)?طلبة|REG STAT04/i, "إحصاءات الطلبة"],
    [/محضر|اجتماع|minutes/i, "محضر اجتماع"],
    [/امتحان|اختبار|exam/i, "اختبار"],
    [/مخرجات|CLO|PLO/i, "مخرجات تعلم"],
    [/احصا|إحصا|statistics/i, "إحصائيات"],
    [/خطة|syllabus/i, "خطة مساق"],
    [/تقرير|report/i, "تقرير"],
  ] as const;
  const type = rules.find((r) => r[0].test(s))?.[1] ?? "";
  return {
    type,
    year: type === "إحصاءات الطلبة" ? "" : filenameYear(name),
    term: /صيف|summer/i.test(s)
      ? "3"
      : /الفصل الثاني|second (term|semester)/i.test(s)
        ? "2"
        : /الفصل (الأول|الاول)|first (term|semester)/i.test(s)
          ? "1"
          : "",
  };
}
