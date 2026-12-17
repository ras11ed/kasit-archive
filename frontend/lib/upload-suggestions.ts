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
  const y = s.match(/(20\d\d)[ /]+(20\d\d)/);
  const type = rules.find((r) => r[0].test(s))?.[1] ?? "";
  return {
    type,
    year:
      type !== "إحصاءات الطلبة" && y && +y[1] + 1 === +y[2]
        ? y[1] + "-" + y[2]
        : "",
    term: /صيف|summer/i.test(s)
      ? "3"
      : /الفصل الثاني|second (term|semester)/i.test(s)
        ? "2"
        : /الفصل (الأول|الاول)|first (term|semester)/i.test(s)
          ? "1"
          : "",
  };
}
