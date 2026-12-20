import {
  datesIn,
  genderOf,
  normalize,
  OTHER_POPULATION,
  parseCount,
  type StatisticsTable,
} from './extract-records.ts';

const aliases = {
  major:
    /^(?:اسم )?(?:ال)?(?:تخصص|برنامج(?: الاكاديمي)?)$|^(major|program(?:me)?|speciali[sz]ation)( name)?$/,
  department: /^(?:اسم )?(?:ال)?قسم(?: الاكاديمي)?$|^(academic )?department( name)?$/,
  period:
    /^(تاريخ التقرير|العام|السنه|تاريخ الاحصائيه|التاريخ|العام الدراسي|السنه الدراسيه|العام الجامعي|العام الاكاديمي|report date|snapshot|date|academic year|year)$/,
  level: /^(مستوي السجل|نوع السجل|record (level|type))$/,
  gender: /^(ال)?جنس$|^(gender|sex)$/,
  male: /^(عدد )?(ال)?ذكور$|^males?( students)?$/,
  female: /^(عدد )?(ال)?اناث$|^females?( students)?$/,
  total:
    /^(ال)?(مجموع|اجمالي|عدد)( الكلي)?( لجميع الدرجات| (ال)?(طلاب|طلبه)( المسجلين)?)?$|^(grand total|total( students)?|students?|student count|number of students|total enrollment|enrollment count|enrol+ment|count)$/,
};
type Key = keyof typeof aliases;
export type Measure = 'male' | 'female' | 'total';
export type Entry = {
  level: 'major' | 'department' | 'college';
  department: string;
  major: string;
  period: string;
  counts: Partial<Record<Measure, number | null>>;
  refs: string[];
};
export interface EnrollmentTable {
  metric: 'enrollment_table_v1';
  id: string;
  documentId: string;
  fileName: string;
  location: string;
  entries: Entry[];
}
function column(n: number): string {
  let label = '';
  for (; n; n = Math.floor((n - 1) / 26)) label = String.fromCharCode(65 + ((n - 1) % 26)) + label;
  return label;
}

function period(text: string) {
  if (!text) return '';
  const { dates, years } = datesIn(text);
  if (dates.length + years.length === 1) return dates[0] ?? years[0];
  if (/^(19|20)\d\d$/.test(normalize(text))) return normalize(text);
  return null;
}

// A projection of approved counts and their coordinates, never the whole worksheet.
export function enrollmentTable(table: StatisticsTable, rowNumbers?: number[]): EnrollmentTable | undefined {
  if (!table.approved) return;
  const context = normalize([table.caption, table.heading, table.fileName.replace(/[_-]/g, ' ')].join(' '));
  if (OTHER_POPULATION.test(context)) return;
  for (let i = 0; i < Math.min(12, table.grid.length); i++) {
    const header = table.grid[i].map((name) => normalize(name).replace(/[_:]+/g, ' ').trim());
    const keys = new Map<Key, number>();
    for (const key of Object.keys(aliases) as Key[]) {
      const indexes = header.flatMap((text, j) => (aliases[key].test(text) ? [j] : []));
      if (indexes.length === 1) keys.set(key, indexes[0]);
      if (indexes.length > 1) keys.set(key, -1);
    }
    if (!keys.has('major') || !(keys.has('total') || (keys.has('male') && keys.has('female')))) continue;
    const preamble = normalize(table.grid.slice(0, i).flat().join(' '));
    if (
      OTHER_POPULATION.test(preamble) ||
      header.some((h) => /^(?:student id|student name|اسم الطالب|الرقم الجامعي)$/.test(h))
    )
      return;
    if ([...keys.values()].includes(-1) || OTHER_POPULATION.test(header.join(' '))) return;
    if (keys.has('gender') && (!keys.has('total') || keys.has('male') || keys.has('female'))) return;
    // A generic quantity in a non-enrollment table is not a student count.
    if (
      !/طلاب|طلبه|students?|enrol+ment|لجميع الدرجات/.test(
        header.join(' ') + ' ' + context + ' ' + preamble,
      ) &&
      !(keys.has('male') && keys.has('female')) &&
      !keys.has('gender')
    )
      return;
    const explicitDates = datesIn([table.caption, table.heading, preamble].join(' '));
    const fallbackStamp =
      explicitDates.dates.length === 1
        ? explicitDates.dates[0]
        : !explicitDates.dates.length && explicitDates.years.length === 1
          ? explicitDates.years[0]
          : '';
    const entries: Entry[] = [];
    for (let r = i + 1; r < table.grid.length; r++) {
      const row = table.grid[r];
      if (!row.some((v) => v.trim())) continue;
      const at = (key: Key) => row[keys.get(key) ?? -1]?.trim() ?? '';
      const major = at('major'),
        department = at('department');
      const kind = normalize(at('level'));
      const stamp = keys.has('period') ? period(at('period')) : fallbackStamp;
      if (stamp === null || (keys.has('period') && !stamp)) return;
      const level = /^(مجموع القسم|اجمالي القسم|department total)$/.test(kind)
        ? 'department'
        : /^(مجموع الكليه|اجمالي الكليه|college total|grand total)$/.test(kind)
          ? 'college'
          : /^(تخصص|برنامج|program|major)$/.test(kind)
            ? 'major'
            : kind
              ? undefined
              : /^(ال)?(مجموع|اجمالي)( الكلي)?$|^(grand )?total$/.test(normalize(major))
                ? 'college'
                : 'major';
      if (!level || (level === 'major' && !major) || (level === 'department' && !department)) return;
      const counts: Entry['counts'] = {},
        refs: string[] = [];
      const read = (source: Measure, target: Measure) => {
        counts[target] = parseCount(at(source)) ?? null;
        refs.push(column(keys.get(source)! + 1) + (rowNumbers?.[r] ?? r + 1));
      };
      if (keys.has('gender')) {
        const gender = genderOf(at('gender'));
        if (!gender) return;
        read('total', gender);
      } else {
        for (const key of ['male', 'female', 'total'] as const) if (keys.has(key)) read(key, key);
      }
      entries.push({
        level,
        period: stamp,
        department: level === 'college' ? '' : department,
        major: level === 'major' ? major : '',
        counts,
        refs,
      });
    }
    if (!entries.some((e) => e.level === 'major')) return;
    return {
      metric: 'enrollment_table_v1',
      id: 'enrollment:' + table.tableId,
      documentId: table.documentId,
      fileName: table.fileName,
      location: table.location,
      entries,
    };
  }
}
