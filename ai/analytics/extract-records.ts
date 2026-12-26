import type { MetricRecord } from './statistics.ts';

// Turns approved student-count tables into MetricRecords without a model.
// A table is used only when its department, gender, degree and date are all explicit.
// Anything unclear yields no records, and document search still covers the document.

export interface StatisticsTable {
  tableId: string;
  documentId: string;
  fileName: string;
  page: number;
  location: string; // e.g. "صفحة 3"
  approved: boolean;
  caption: string;
  heading: string; // text directly before the table
  text: string; // all text around the tables on the same page
  grid: string[][]; // merged cells repeat their text
}

type Gender = 'male' | 'female' | 'total';
interface Cell { department: string | null; degree: string; gender: Gender; value: number | null; row: number; column: number }

const clean = (value: string) => value.normalize('NFKC').replace(/[‎‏؜‪-‮⁦-⁩ـ]/g, '').replace(/\s+/g, ' ').trim();
const westernDigits = (value: string) => value.replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 1632)).replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 1776));
export const normalize = (value: string) => westernDigits(clean(value)).toLowerCase()
  .replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/[ً-ْ]/g, '');

const GENDERS: [Gender, RegExp][] = [
  ['male', /^(ال)?(ذكر|ذكور)$|^males?$/],
  ['female', /^(ال)?(انثي|اناث)$|^females?$/],
  ['total', /^(ال)?(مج|مجموع|اجمالي|كلي)( (ال)?(كلي|نهائي|عام))?$|^(grand |sub)?total$/],
];
const DEGREES: [string, RegExp][] = [
  ['bachelor', /بكالور|bachelor|undergraduate/],
  ['master', /ماجستير|master/],
  ['doctorate', /دكتورا|ph\.?d|doctora/],
  ['diploma', /دبلوم|diploma/],
];
const DEPARTMENT_HEADER = /^((اسم|اسماء) )?(ال)?(قسم|اقسام)( (ال)?(اكاديمي|اكاديميه|علمي))?( ?\/ ?(ال)?جنس)?$|^(academic )?departments?( name)?( ?\/ ?gender)?$/;
const DEPARTMENT_CELL = /^قسم |^department of /;
const MAJOR_HEADER = /تخصص|major|speciali[sz]ation/;
const DEGREE_HEADER = /^(ال)?(درجه|درجه علميه|مرحله|برنامج)( (ال)?(علميه|دراسيه))?$|^(degree|level|program)$/;
const TOTAL_ROW = /^(ال)?(مج|مجموع|اجمالي)( |$)|^(ال)?كليه( |$)|^(grand )?total( |$)|^(faculty|college|school) /;
// Labels that name the measure without narrowing which students are counted.
const GENERIC_LABEL = /^((ال)?(عدد|اعداد) )?(ال)?(طلاب|طلبه|عدد|اعداد|جنس|برنامج|درجه|درجه علميه)( (ال)?مسجلين)?$|^(number of |enrolled )?(students|enrol+ment|gender|count|degree|program)$/;
const STUDENTS = /طلاب|طلبه|students?|enrol+/;
// Counts of other groups must never be reported as enrolled students.
export const OTHER_POPULATION = /خريج|مقبول|مستجد|منسحب|وافد|متوقع|هييه التدريس|هيئه التدريس|مدرس|موظف|graduates|graduated|admitted|applicants|withdrawn|staff|employees|faculty members/;

export const genderOf = (text: string) => GENDERS.find(([, pattern]) => pattern.test(normalize(text)))?.[0];
const degreesIn = (text: string) => DEGREES.filter(([, pattern]) => pattern.test(normalize(text))).map(([name]) => name);

// undefined: not a count at all. null: the source leaves the value blank.
export function parseCount(text: string): number | null | undefined {
  const value = westernDigits(clean(text));
  if (!value || /^[-–—]+$/.test(value)) return null;
  if (!/^\d+$|^\d{1,3}([,٬]\d{3})+$/.test(value)) return undefined;
  const count = Number(value.replace(/[,٬]/g, ''));
  return Number.isSafeInteger(count) ? count : undefined;
}

export function datesIn(text: string) {
  const source = westernDigits(clean(text));
  const dates = new Set<string>();
  const add = (year: string, month: string, day: string) => {
    const iso = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
    const date = new Date(iso + 'T00:00:00Z');
    if (Number.isFinite(date.getTime()) && date.toISOString().startsWith(iso)) dates.add(iso);
  };
  for (const [, y, m, d] of source.matchAll(/(?<!\d)((?:19|20)\d{2}) ?[-/.] ?(\d{1,2}) ?[-/.] ?(\d{1,2})(?!\d)/g)) add(y, m, d);
  for (const [, d, m, y] of source.matchAll(/(?<!\d)(\d{1,2}) ?[-/.] ?(\d{1,2}) ?[-/.] ?((?:19|20)\d{2})(?!\d)/g)) add(y, m, d);
  const years = new Set<string>();
  for (const [, a, b] of source.matchAll(/(?<!\d)((?:19|20)\d{2}) ?[-–/] ?((?:19|20)\d{2})(?!\d)/g)) {
    if (Math.abs(Number(a) - Number(b)) === 1) years.add([a, b].sort().join('-'));
  }
  return { dates: [...dates], years: [...years] };
}

// The closest text that names a period decides; two candidates at one level are ambiguous.
function periodOf(levels: string[]): { snapshot: string; academicYear: string | null } | undefined {
  for (const level of levels) {
    const { dates, years } = datesIn(level);
    if (!dates.length && !years.length) continue;
    if (dates.length > 1 || years.length > 1) return;
    return { snapshot: dates[0] ?? years[0], academicYear: years[0] ?? null };
  }
}

function readCells(table: StatisticsTable): { cells: Cell[]; titles: string[]; headers: string[] } | undefined {
  const rows = table.grid.map((cells, index) => ({ index, cells: cells.map(clean) })).filter(row => row.cells.some(Boolean));
  const width = Math.max(0, ...rows.map(row => row.cells.length));
  if (rows.length < 2 || width < 3) return;
  const at = (row: number, column: number) => rows[row]?.cells[column] ?? '';
  const columns = Array.from({ length: width }, (_, column) => column);

  // Gender is either a header above the counts or a label column beside them.
  const has = (texts: string[], gender: Gender) => texts.some(text => genderOf(text) === gender);
  const genderRow = rows.findIndex(row => has(row.cells, 'male') && has(row.cells, 'female'));
  const genderColumns = genderRow >= 0 ? [] : columns.filter(column => {
    const texts = rows.map((_, row) => at(row, column));
    return has(texts, 'male') && has(texts, 'female');
  });
  if (genderRow < 0 && genderColumns.length !== 1) return;
  const genderColumn = genderColumns[0];
  const firstData = genderRow >= 0 ? genderRow + 1 : rows.findIndex((_, row) => ['male', 'female'].includes(genderOf(at(row, genderColumn)) ?? ''));
  if (firstData < 1) return;

  const titles: string[] = [];
  const headerRows: number[] = [];
  for (let row = 0; row < firstData; row++) {
    const texts = columns.map(column => at(row, column));
    const filled = texts.filter(Boolean);
    if (filled.length === 1 ? texts[0] : filled.length === width && new Set(filled).size === 1) titles.push(filled[0]);
    else headerRows.push(row);
  }
  const path = (column: number) => [...new Set(headerRows.map(row => at(row, column)).filter(Boolean))];
  const headers = [...new Set(columns.flatMap(path))];

  const dataRows = rows.map((_, row) => row).slice(firstData);
  let departmentColumns = columns.filter(column => column !== genderColumn && path(column).some(label => DEPARTMENT_HEADER.test(normalize(label))));
  if (!departmentColumns.length) {
    departmentColumns = columns.filter(column => {
      const names = dataRows.map(row => normalize(at(row, column))).filter(name => name && !TOTAL_ROW.test(name));
      return column !== genderColumn && names.length > 0 && names.every(name => DEPARTMENT_CELL.test(name));
    });
  }
  if (departmentColumns.length !== 1) return;
  const departmentColumn = departmentColumns[0];
  const labels = columns.filter(column => column !== departmentColumn && column !== genderColumn);
  // Rows split by major are not department totals.
  if (labels.some(column => path(column).some(label => MAJOR_HEADER.test(normalize(label))))) return;
  const degreeColumn = labels.find(column => path(column).some(label => DEGREE_HEADER.test(normalize(label))) &&
    dataRows.some(row => degreesIn(at(row, column)).length));

  // With no degree stated, "all" is safe only if nothing nearby mentions a specific degree.
  const titleDegrees = degreesIn([table.caption, table.heading, ...titles].join(' '));
  const nearbyDegrees = degreesIn([table.text, table.fileName, ...headers].join(' '));
  const defaultDegree = titleDegrees.length === 1 ? titleDegrees[0] : titleDegrees.length || nearbyDegrees.length ? undefined : 'all';
  // A total column covers the degrees listed beside it, or only the degree in the title.
  const totalDegree = titleDegrees.length !== 1 && degreesIn(headers.join(' ')).length > 1 ? 'all' : defaultDegree;

  const measures: { column: number; degree?: string; gender?: Gender }[] = [];
  for (const column of labels) {
    if (column === degreeColumn) continue;
    const parts = path(column);
    const genders = parts.map(genderOf).filter((gender): gender is Gender => Boolean(gender));
    const gender = genders.find(value => value !== 'total');
    const rest = parts.filter(label => !genderOf(label) && !GENERIC_LABEL.test(normalize(label)));
    if (!parts.length || rest.some(label => degreesIn(label).length !== 1)) continue; // e.g. "السنة الأولى", "النسبة"
    const degrees = [...new Set(rest.flatMap(degreesIn))];
    if (degrees.length > 1 || (genderRow >= 0 && !genders.length)) continue;
    // A blank group header may belong to its neighbour, so the degree would be a guess.
    if (headerRows.some(row => !at(row, column) && labels.some(other => at(row, other)))) return;
    const degree = degrees[0] ?? (degreeColumn !== undefined ? undefined : genders.includes('total') && (gender || genderRow < 0) ? totalDegree : defaultDegree);
    if (!degree && degreeColumn === undefined) {
      if (gender || genderRow < 0) return;
      continue;
    }
    measures.push({ column, degree, gender: genderRow >= 0 ? gender ?? 'total' : undefined });
  }

  const cells: Cell[] = [];
  let previousDepartment = '';
  let seenGenders = new Set<Gender>();
  for (const row of dataRows) {
    const rowGender = genderColumn === undefined ? undefined : genderOf(at(row, genderColumn));
    let name = at(row, departmentColumn);
    if (genderColumn !== undefined) {
      if (!rowGender) { if (name && !TOTAL_ROW.test(normalize(name))) return; continue; }
      // An unmerged label cell leaves the department's following gender lines blank.
      if (!name && !seenGenders.has(rowGender)) name = previousDepartment;
      if (name !== previousDepartment) seenGenders = new Set();
      seenGenders.add(rowGender);
    }
    if (!name) {
      if (measures.some(measure => at(row, measure.column))) return; // counts without a department
      continue;
    }
    if (DEPARTMENT_HEADER.test(normalize(name))) continue; // header repeated on a new page
    previousDepartment = name;
    const isTotal = TOTAL_ROW.test(normalize(name));
    if (!isTotal && !/\p{L}/u.test(name)) return;
    let rowDegree: string | undefined;
    if (degreeColumn !== undefined) {
      const text = at(row, degreeColumn);
      const found = degreesIn(text);
      rowDegree = found.length === 1 ? found[0] : /^(ال)?(كل|جميع)( |$)/.test(normalize(text)) || genderOf(text) === 'total' ? 'all' : undefined;
      if (!rowDegree) { if (isTotal) continue; return; }
    }
    for (const measure of measures) {
      const value = parseCount(at(row, measure.column));
      if (value === undefined) return;
      cells.push({
        department: isTotal ? null : clean(name.replace(/^قسم\s+|^department of\s+/i, '')),
        degree: measure.degree ?? rowDegree!, gender: rowGender ?? measure.gender!, value,
        row: rows[row].index + 1, column: measure.column + 1,
      });
    }
  }
  return { cells, titles, headers };
}

// The table's own totals must agree with its parts; otherwise something was misread.
function consistent(cells: Cell[]) {
  const values = new Map<string, number | null>();
  for (const cell of cells) {
    if (cell.department === null) continue;
    const key = JSON.stringify([cell.department, cell.degree, cell.gender]);
    if (values.has(key)) return false;
    values.set(key, cell.value);
  }
  for (const cell of cells) {
    if (cell.value === null) continue;
    if (cell.department === null) {
      const parts = cells.filter(other => other.department !== null && other.degree === cell.degree && other.gender === cell.gender);
      if (parts.length && parts.every(part => part.value !== null) && parts.reduce((sum, part) => sum + part.value!, 0) !== cell.value) return false;
    } else if (cell.gender === 'total') {
      const male = values.get(JSON.stringify([cell.department, cell.degree, 'male']));
      const female = values.get(JSON.stringify([cell.department, cell.degree, 'female']));
      if (male != null && female != null && male + female !== cell.value) return false;
    }
  }
  return true;
}

// UJ REG_STAT04 exports can place department labels outside the grid. Only
// accept the complete KASIT layout, with every subtotal checked against its
// majors and the final college total checked across both pages.
function registrationReport(tables: readonly StatisticsTable[]) {
  const result = new Map<StatisticsTable, Cell[]>();
  const pages = tables.filter(t => /\bREG_STAT04\b/.test(clean(t.text))).sort((a,b) => a.page - b.page);
  if (pages.length !== 2 || pages[0].documentId !== pages[1].documentId) return result;
  const names = [['علم الحاسوب', 'أنظمة المعلومات الحاسوبية', 'تكنولوجيا المعلومات'], ['الذكاء الاصطناعي']];
  const totals = [0, 0, 0];
  const period = periodOf([pages.map(t => t.text).join(' ')]);
  if (!period) return result;
  for (const [p, table] of pages.entries()) {
    const text = normalize(table.text);
    const grid = table.grid.map(row => row.map(clean));
    // Older review files kept section headings in page text instead of their rows.
    const markers = (label: string) => text.split(label).length - 1 +
      grid.filter(row => normalize(row[19] ?? '') === label).length;
    if (table.page !== p + 1 || !table.approved || periodOf([text])?.snapshot !== period.snapshot ||
        !text.includes('الطلبه المسجلين') || !text.includes('كليه الملك عبدالله الثاني لتكنولوجيا المعلومات') ||
        markers('مجموع القسم') !== names[p].length ||
        !grid.length || grid.some(row => row.length !== 20) || grid[0][0] !== 'مج') return;
    const cells: Cell[] = [];
    let row = 1;
    const separator = () => grid[row]?.slice(0, 19).every(value => !value);
    const triple = () => {
      const values: number[] = [];
      for (const gender of ['male', 'female', 'total']) {
        const line = grid[row++];
        if (!line || genderOf(line[18].replace(/\s/g, '')) !== gender) return;
        const n = parseCount(line[0]);
        if (n == null) return;
        values.push(n);
      }
      if (values[0] + values[1] === values[2]) return values;
    };
    for (const department of names[p]) {
      if (!separator()) return;
      const label = grid[row++][19];
      if (label ? normalize(label) !== normalize(department) : !text.includes(normalize(department))) return;
      const sum = [0, 0, 0];
      let majors = 0;
      while (grid[row]?.[19] && !separator()) {
        const counts = triple();
        if (!counts) return;
        counts.forEach((n, i) => sum[i] += n);
        majors++;
      }
      if (!majors || !separator() || (grid[row][19] && normalize(grid[row][19]) !== 'مجموع القسم')) return;
      row++;
      const subtotal = triple();
      if (!subtotal || subtotal.some((n, i) => n !== sum[i])) return;
      subtotal.forEach((n, i) => totals[i] += n);
      (['male', 'female'] as const).forEach((gender, i) => cells.push({
        department, degree: 'all', gender, value: subtotal[i], row: row - 2 + i, column: 1,
      }));
    }
    if (p === 1) {
      if (markers('مجموع الكليه') !== 1 || !separator() || (grid[row][19] && normalize(grid[row][19]) !== 'مجموع الكليه')) return;
      row++;
      const college = triple();
      if (!college || college.some((n, i) => n !== totals[i])) return;
    }
    if (row !== grid.length) return;
    result.set(table, cells);
  }
  return result;
}

export function extractMetricRecords(tables: readonly StatisticsTable[]): MetricRecord[] {
  const records = new Map<string, MetricRecord | null>();
  const report = registrationReport(tables);
  for (const table of tables) {
    const cells = report?.get(table);
    const read = cells ? { cells, titles: [table.text], headers: [] } : readCells(table);
    if (!read || !consistent(read.cells)) continue;
    const title = [table.caption, table.heading, ...read.titles].join(' \n ');
    const subject = normalize([title, table.fileName, ...read.headers].join(' '));
    if (OTHER_POPULATION.test(subject) || !STUDENTS.test(subject + ' ' + normalize(table.text))) continue;
    const period = periodOf([title, table.fileName, table.text]);
    if (!period) continue;
    for (const cell of read.cells) {
      if (cell.department === null || cell.gender === 'total') continue;
      const key = JSON.stringify([period.snapshot, normalize(cell.department), cell.degree, cell.gender]);
      const previous = records.get(key);
      if (previous !== undefined) {
        if (previous && previous.value !== cell.value) records.set(key, null); // the document contradicts itself
        continue;
      }
      records.set(key, {
        id: `${table.tableId}:${cell.row}:${cell.column}`, documentId: table.documentId, fileName: table.fileName,
        page: table.page, location: table.location, table: clean(table.caption) || `جدول ${table.tableId.split('-').pop()}`,
        approved: table.approved, metric: 'student_count', ...period,
        department: cell.department, degree: cell.degree, gender: cell.gender, value: cell.value,
      });
    }
  }
  return [...records.values()].filter(record => record !== null);
}
