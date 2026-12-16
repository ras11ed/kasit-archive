export const kinds = [
  "standard",
  "course",
  "committee",
  "folder",
  "requirement",
  "outcome",
  "decision",
  "task",
  "event",
] as const;
export type Kind = (typeof kinds)[number];
export type Item = {
  id: string;
  kind: Kind;
  title: string;
  description: string;
  program: string;
  parent: string | null;
  year: string;
  term: string;
  due: string | null;
  assignee: string | null;
  creator: string;
  state: "open" | "active" | "done";
  target: number | null;
  actual: number | null;
  seq: number;
  links: string[];
};
export type Program = {
  id: string;
  name: string;
  department: string;
  manage: boolean;
};
export type Member = { id: string; name: string; program: string };
export type Evidence = {
  id: string;
  name: string;
  program: string;
  date: string;
  revision: number;
  size: number;
  metadata: Record<string, string>;
};
export type Activity = {
  action: string;
  actor: string;
  at: string;
  title: string;
  program: string;
};
export type Workspace = {
  programs: Program[];
  people: Member[];
  items: Item[];
  files: Evidence[];
  activity: Activity[];
};
export const parents: Record<Kind, Kind[]> = {
  standard: [],
  course: [],
  committee: [],
  folder: ["folder"],
  requirement: ["standard", "course"],
  outcome: ["course", "standard"],
  task: [
    "course",
    "standard",
    "committee",
    "decision",
    "outcome",
    "requirement",
  ],
  decision: ["committee"],
  event: ["committee", "course", "standard"],
};
export function academicYear(date = new Date()) {
  const y = date.getFullYear() - (date.getMonth() < 8 ? 1 : 0);
  return y + "-" + (y + 1);
}
export function readiness(items: Item[]) {
  const required = items.filter((x) => x.kind === "requirement");
  const missing = required.filter((x) => !x.links.length);
  const total = required.length,
    done = total - missing.length;
  return {
    total,
    done,
    missing,
    percent: total ? Math.round((done * 100) / total) : null,
  };
}
export function portfolio(items: Item[], id: string) {
  const found = new Set([id]);
  for (let i = 0; i < items.length; i++) {
    const n = found.size;
    for (const x of items) if (x.parent && found.has(x.parent)) found.add(x.id);
    if (n === found.size) break;
  }
  return items.filter((x) => found.has(x.id));
}
export function suggestions(name: string) {
  const s = name.normalize("NFKC").replace(/[_-]/g, " ");
  const rules = [
    [/محضر|اجتماع|minutes/i, "محضر اجتماع"],
    [/امتحان|اختبار|exam/i, "اختبار"],
    [/مخرجات|CLO|PLO/i, "مخرجات تعلم"],
    [/احصا|إحصا|statistics/i, "إحصائيات"],
    [/خطة|syllabus/i, "خطة مساق"],
    [/تقرير|report/i, "تقرير"],
  ] as const;
  const y = s.match(/(20\d\d)[ /]+(20\d\d)/);
  return {
    type: rules.find((r) => r[0].test(s))?.[1] ?? "",
    year: y && +y[1] + 1 === +y[2] ? y[1] + "-" + y[2] : "",
    term: /صيف|summer/i.test(s)
      ? "3"
      : /الثاني|second/i.test(s)
        ? "2"
        : /الأول|الاول|first/i.test(s)
          ? "1"
          : "",
  };
}
