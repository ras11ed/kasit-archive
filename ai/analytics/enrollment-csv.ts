import type { NeonQueryFunction } from '@neondatabase/serverless';
import type { AnalyticsAnswer } from './agent.ts';
import { normalize } from './extract-records.ts';
import { parseGenderCalculation, genderMetrics, genderSummary } from './gender-calculations.ts';
import { enrollmentTable, type EnrollmentTable, type Entry, type Measure } from './enrollment-table.ts';

type Chunk = { location?: string; id: string; fileName: string; content: string; chunkIndex: number };
type Row = Map<string, string>;
const missing = (answer: string): AnalyticsAnswer => ({
  status: 'insufficient_evidence',
  answer,
  sources: [],
  steps: ['getStatistics'],
});

// CSV cells in the approved index carry their original addresses. Chunks overlap,
// so a cell can occur twice. Skip partial lines and never count the overlap twice.
function cells(chunks: Chunk[]) {
  const rows = new Map<number, Row>();
  for (const chunk of chunks) {
    const lines = chunk.content.split('\n');
    if (chunk !== chunks[0]) lines.shift();
    for (const line of lines) {
      const match = /^([A-Z]+)([1-9]\d*): (".*")$/.exec(line);
      if (!match) continue;
      let value: string;
      try {
        value = JSON.parse(match[3]);
      } catch {
        continue;
      }
      const number = Number(match[2]);
      const row = rows.get(number) ?? new Map<string, string>();
      if (row.has(match[1]) && row.get(match[1]) !== value) return;
      row.set(match[1], value);
      rows.set(number, row);
    }
  }
  return rows;
}

// Only match whole program names. Keep the label, grouping and references
// from the approved table, including ambiguity when multiple rows match.
const academicNames = new Map<string, string>([
  ['data science', 'علم البيانات'],
  ['computer science', 'علم الحاسوب'],
  ['artificial intelligence', 'الذكاء الاصطناعي'],
  ['cybersecurity', 'الامن السيبراني'],
  ['computer information systems', 'نظم المعلومات الحاسوبيه'],
  ['information technology', 'تكنولوجيا المعلومات'],
  ['business information technology', 'تكنولوجيا معلومات الاعمال'],
]);
function nameKey(value: string) {
  const key = normalize(value);
  return academicNames.get(key) ?? key;
}

function baseCountIntent(question: string) {
  const raw = normalize(question)
    .replace(/^(?:(?:لو سمحت|بدي|اعطيني|اعطني|هات|احكيلي|ممكن|please|show me) )+/, '')
    .replace(/[؟?.!]+$/, '')
    .trim();
  const year = raw.match(/(?:^|\s)(?:(?:في|عام|لعام|سنه|in|for) )?((?:19|20)\d\d)$/);
  const text = year ? raw.slice(0, year.index).trim() : raw;
  const period = year?.[1];
  if (/\d|خريج|مقبول|مستجد|علامات|نسب|قارن|مقارن|معدل|grades|graduates|compare|percentage/.test(text)) return;
  const breakdown =
    /(?:all|each|every|by|per) (?:major|program|programme)s?\b/.test(text) ||
    /(?:جميع|كل|كافه) (?:ال)?تخصصات|كل تخصص(?: |$)|حسب (?:ال)?تخصص(?:ات)?(?: |$)|التخصصات (?:وعدد|واعداد)|(?:احصائيه|احصائيات|توزيع الطلبه) (?:عن |ل)?التخصصات$/.test(
      text,
    );
  if (
    breakdown &&
    /احصا|عدد|اعداد|كم|طلاب|طلبه|students?|enrol+ment|statistics/.test(text) &&
    !/\d|بكالور|ماجستير|دكتوراه|دبلوم|bachelor|master|phd|diploma|department |in the department|السنه|قارن|مقارن|نسب|قسم |اعلي|اقل|اكثر|توقع|خريج|معدل|علامات/.test(
      text,
    )
  ) {
    return { allMajors: true, year: period } as const;
  }
  const match =
    /^(?:how many students(?: are)?(?: enrolled)?|student count|number of students) (?:in |for )?(?:the )?(?:(major|program|department)(?: of)? )?(.+)$/.exec(
      text,
    ) ??
    /^(?:ما |شو |كم )?(?:عدد|اعداد|كم) (?:ال)?(?:طلاب|طلبه|طالب)(?: في| ب)? (?:ب?(تخصص|برنامج|قسم) )?(.+)$/.exec(
      text,
    );
  if (!match) return;
  const suffix = / (major|program|department)$/.exec(match[2]);
  if (suffix && match[1]) return;
  const kind = match[1] ?? suffix?.[1];
  const name = nameKey(match[2].slice(0, suffix?.index));
  if (!name) return;
  return {
    allMajors: false,
    year: period,
    name,
    department: kind === 'قسم' || kind === 'department',
    explicit: Boolean(kind),
  } as const;
}

function countIntent(question: string) {
  const calculation = parseGenderCalculation(question);
  const intent = baseCountIntent(calculation?.countQuestion ?? question);
  return intent && { ...intent, calculation };
}

type Counts = { male: number | null; female: number | null; total: number };
type Group = { name: string; department: string; counts: Counts; refs: string[]; repeated: boolean };
const incomplete = () =>
  missing('تعذّر التحقق من أعداد الطلبة. راجع القيم الناقصة أو المتعارضة والمجاميع في الجدول.');
const unclear = () => missing('توجد إحصاءات مختلفة. حدّد ملفًا واحدًا أو فترة التقرير المطلوبة.');
const escape = (s: string) => s.replace(/[\r\n]+/g, ' ').replace(/[|<>*_\x60[\]\\]/g, '\\$&');

function sum(items: Counts[]): Counts {
  const field = (k: 'male' | 'female') =>
    items.every((i) => i[k] !== null) ? items.reduce((s, i) => s + i[k]!, 0) : null;
  return { male: field('male'), female: field('female'), total: items.reduce((s, i) => s + i.total, 0) };
}

function collect(entries: Entry[], checked: boolean): Group | undefined {
  const values: Record<Measure, number[]> = { male: [], female: [], total: [] };
  for (const row of entries) {
    for (const key of ['male', 'female', 'total'] as const) {
      const value = row.counts[key];
      if (value === undefined) continue;
      if (value === null || !Number.isSafeInteger(value) || value < 0) return;
      values[key].push(value);
    }
  }
  const n = Math.max(values.total.length, values.male.length);
  if (
    !n ||
    (n > 1 && !checked) ||
    values.male.length !== values.female.length ||
    (values.male.length && values.total.length && values.total.length !== values.male.length)
  )
    return;
  const add = (v: number[]) => v.reduce((a, b) => a + b, 0);
  const male = values.male.length ? add(values.male) : null;
  const female = values.female.length ? add(values.female) : null;
  const total = values.total.length ? add(values.total) : add(values.male) + add(values.female);
  if (!Number.isSafeInteger(total) || (male !== null && female !== null && male + female !== total)) return;
  return {
    name: entries[0].major,
    department: entries[0].department,
    counts: { male, female, total },
    refs: entries.flatMap((e) => e.refs),
    repeated: n > 1,
  };
}

function report(
  table: EnrollmentTable,
  intent: NonNullable<ReturnType<typeof countIntent>>,
  period: string,
  entries: Entry[],
): AnalyticsAnswer | undefined {
  const grouped = new Map<string, Entry[]>();
  for (const row of entries) {
    const key = JSON.stringify([row.level, row.department, row.major]);
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key)!.push(row);
  }
  const groups = [...grouped.values()];
  const checks = groups.filter((g) => g[0].level !== 'major');
  const majors = groups.filter((g) => g[0].level === 'major');
  const selected = intent.allMajors
    ? majors
    : (intent.department ? checks : majors).filter(
        ([r]) => nameKey(intent.department ? r.department : r.major) === intent.name,
      );
  if (!selected.length) return;
  if (!intent.allMajors && !intent.explicit && entries.some((e) => nameKey(e.department) === intent.name))
    return missing('الاسم يطابق قسمًا وتخصصًا. هل تقصد مجموع القسم أم عدد طلبة التخصص؟');
  if (!intent.allMajors && selected.length > 1) return unclear();
  const result: Group[] = [];
  for (const group of selected) {
    const verified =
      group[0].level === 'major' &&
      checks.some(([c]) => !c.department || c.department === group[0].department);
    const item = collect(group, verified);
    if (!item) return incomplete();
    const reported = group.filter((e) => e.counts.total !== undefined);
    if (intent.allMajors && !intent.calculation && reported.length) item.refs = reported.map((e) => e.refs[e.refs.length - 1]);
    result.push(item);
  }
  if (intent.allMajors || result.some((g) => g.repeated)) {
    for (const check of checks) {
      const expected = collect(check, false);
      if (!expected) return incomplete();
      const members = majors.filter(([r]) => !expected.department || expected.department === r.department);
      const parts: Counts[] = [];
      for (const member of members) {
        const item = collect(member, true);
        if (!item) return incomplete();
        parts.push(item.counts);
      }
      const actual = sum(parts);
      if (
        !parts.length ||
        actual.total !== expected.counts.total ||
        (expected.counts.male !== null && actual.male !== null && expected.counts.male !== actual.male)
      )
        return incomplete();
    }
  }
  result.sort((a, b) => b.counts.total - a.counts.total || a.name.localeCompare(b.name, 'ar'));
  const totals = sum(result.map((r) => r.counts));
  if (!Number.isSafeInteger(totals.total)) return incomplete();
  const date = period ? ' حسب تقرير ' + escape(period) : '';
  const scope = intent.allMajors
    ? ''
    : intent.department
      ? 'قسم ' + result[0].department
      : 'تخصص ' + result[0].name;
  const display = (n: number | null) => (n === null ? '—' : String(n));
  const calculation = intent.calculation;
  if (calculation && intent.allMajors && !checks.some(g => g[0].level === 'college')) return incomplete();
  const derived = calculation && genderSummary(totals, calculation.operation, calculation.femaleFirst,
    (intent.allMajors ? 'إجمالي التخصصات' : escape(scope)) + date, '[1]');
  if (calculation && !derived) return incomplete();
  if (calculation && intent.allMajors && result.some(row => !genderMetrics(row.counts))) return incomplete();
  const lines = derived ? [...derived, ...(intent.allMajors ? [
    '', `| القسم | التخصص | ذكور | إناث | % ذكور | % إناث | ${calculation.femaleFirst ? 'إناث : ذكور' : 'ذكور : إناث'} | الفرق العددي |`,
    '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...result.map(({name, department, counts}) => {
      const m = genderMetrics(counts)!;
      return `| ${escape(department) || '—'} | ${escape(name)} | ${m.male} | ${m.female} | ${m.maleShare} | ${m.femaleShare} | ${calculation.femaleFirst ? m.femaleRatio : m.maleRatio} | ${m.difference} |`;
    }),
    `النسب المئوية لكل تخصص محسوبة من إجمالي طلبة ذلك التخصص [1].`,
  ] : [])] : intent.allMajors
    ? [
        `إجمالي الطلبة **${totals.total}**، وعدد التخصصات **${result.length}**${date} [1].`,
        '',
        '| القسم | التخصص | ذكور | إناث | المجموع |',
        '| --- | --- | ---: | ---: | ---: |',
        ...result.map(
          ({ name, department, counts: c }) =>
            `| ${escape(department) || '—'} | ${escape(name)} | ${display(c.male)} | ${display(c.female)} | **${c.total}** |`,
        ),
        `| **الإجمالي** | | **${display(totals.male)}** | **${display(totals.female)}** | **${totals.total}** |`,
      ]
    : [
        `عدد طلبة ${escape(scope)} **${totals.total}**${date} [1].`,
        ...(totals.male === null
          ? []
          : ['', `- الذكور **${totals.male}** [1]`, `- الإناث **${totals.female}** [1]`]),
      ];
  if (totals.male === null) lines.push('', 'لم يرد تفصيل كامل حسب الجنس في الجدول.');
  const repeated = result.filter((r) => r.repeated).map((r) => escape(r.name));
  if (repeated.length)
    lines.push('', `جُمعت السجلات المتكررة ضمن القسم نفسه (${repeated.join('، ')}) بعد مطابقة المجاميع [1].`);
  const refs = result.flatMap((r) => r.refs);
  const location =
    table.location +
    ' · ' +
    (refs.length <= 15 ? refs.join('، ') : refs.slice(0, 3).join('، ') + ' … ' + refs.at(-1));
  return {
    status: 'answered',
    answer: lines.join('\n'),
    steps: ['تجميع الأعداد والتحقق من المجاميع'],
    sources: [
      {
        documentId: table.documentId,
        fileName: table.fileName,
        reference: 1,
        location,
        text: result
          .map((r) => [period, r.department, r.name, r.refs.join(', '), ...(calculation ? [`ذكور ${r.counts.male}`, `إناث ${r.counts.female}`] : []), r.counts.total].join(' · '))
          .join('\n'),
      },
    ],
  };
}

export function enrollmentAnswer(
  question: string,
  chunks: Chunk[],
  allowed: readonly string[],
  stored: EnrollmentTable[] = [],
): AnalyticsAnswer | undefined {
  const intent = countIntent(question);
  if (!intent) return;
  const permitted = new Set(allowed);
  const tables = stored.filter((t) => permitted.has(t.documentId));
  const files = new Map<string, Chunk[]>();
  for (const chunk of chunks) {
    if (!permitted.has(chunk.id)) continue;
    const key = JSON.stringify([chunk.id, chunk.location]);
    if (!files.has(key)) files.set(key, []);
    files.get(key)!.push(chunk);
  }
  for (const file of files.values()) {
    const rows = cells(file);
    if (!rows?.size) continue;
    const grid: string[][] = [],
      numbers: number[] = [];
    for (const [index, row] of rows) {
      const line: string[] = [];
      for (const [letters, text] of row) {
        const n = [...letters].reduce((a, b) => a * 26 + b.charCodeAt(0) - 64, 0);
        if (n > 16384) return incomplete();
        line[n - 1] = text;
      }
      grid.push(Array.from(line, (v) => v ?? ''));
      numbers.push(index);
    }
    const { id, fileName, location } = file[0];
    const table = enrollmentTable(
      {
        documentId: id,
        fileName,
        location: location ?? 'CSV',
        grid,
        tableId: location ?? 'CSV',
        page: 1,
        approved: true,
        heading: '',
        caption: '',
        text: '',
      },
      numbers,
    );
    if (table) tables.push(table);
  }
  const answers = new Map<string, AnalyticsAnswer>();
  const availablePeriods = new Set<string>();
  for (const table of tables) {
    const periods = new Map<string, Entry[]>();
    for (const row of table.entries) {
      if (intent.year && !row.period.startsWith(intent.year)) {
        if (intent.allMajors || nameKey(intent.department ? row.department : row.major) === intent.name) {
          availablePeriods.add(row.period || 'تاريخ غير محدّد');
        }
        continue;
      }
      if (!periods.has(row.period)) periods.set(row.period, []);
      periods.get(row.period)!.push(row);
    }
    for (const [period, entries] of periods) {
      const result = report(table, intent, period, entries);
      if (!result) continue;
      if (result.status !== 'answered') return result;
      answers.set(result.answer, result);
    }
  }
  if (answers.size > 1) return unclear();
  if (!answers.size && availablePeriods.size)
    return missing(
      'لا توجد إحصائية مطابقة للسنة المطلوبة. الفترات المتاحة هي ' + [...availablePeriods].sort().join('، '),
    );
  return answers.values().next().value;
}

export async function answerFromEnrollment(
  sql: NeonQueryFunction<false, false>,
  question: string,
  ids: string[],
) {
  if (!ids.length || !countIntent(question)) return;
  const stored = await sql`select a.record, a.document_id as id from analytics_records a
    where a.document_id=any(${ids}::uuid[]) and record->>'metric'='enrollment_table_v1'`;
  const tables = stored
    .map((r) => r.record as EnrollmentTable)
    .filter((t, i) => t.documentId === stored[i].id);
  const indexed = new Set(tables.map((t) => t.documentId));
  const legacy = ids.filter((id) => !indexed.has(id));
  const chunks = legacy.length
    ? await sql`
    select d.id,d.file_name as "fileName",c.location,c.chunk_index as "chunkIndex",c.content
    from rag_documents d join rag_chunks c on c.document_id=d.id
    where d.status='indexed' and d.id=any(${legacy}::uuid[]) and d.file_name ~* '[.](csv|xlsx)$'
    order by d.id,c.chunk_index limit 5001
  `
    : [];
  if (chunks.length > 5000) return missing('حدّد ملف إحصاءات واحدًا للبحث في جدول كبير.');
  return enrollmentAnswer(question, chunks as Chunk[], ids, tables);
}
