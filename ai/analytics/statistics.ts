export interface MetricRecord {
  id: string;
  documentId: string;
  fileName: string;
  page: number;
  location?: string; // the place in the source when it is not simply a page
  table: string;
  approved: boolean;
  metric: 'student_count';
  snapshot: string;
  academicYear: string | null;
  department: string;
  degree: string;
  gender: 'male' | 'female';
  value: number | null;
}

export interface StatisticsQuery {
  snapshot: string;
  department?: string;
  degree: string;
}

export interface DepartmentStatistics {
  department: string;
  male: number | null;
  female: number | null;
  total: number | null;
  sources: MetricRecord[];
}

export function getStatistics(
  records: readonly MetricRecord[],
  query: StatisticsQuery,
  allowedDocumentIds: readonly string[],
) {
  if (!query.snapshot || !query.degree) throw new Error('حددي الإحصائية والدرجة المطلوبة.');
  const allowed = new Set(allowedDocumentIds);
  const unique = new Map<string, MetricRecord>();
  const cells = new Set<string>();
  for (const record of records) {
    if (!record.approved || !allowed.has(record.documentId)) continue;
    if (record.snapshot !== query.snapshot || record.degree !== query.degree) continue;
    if (query.department && record.department !== query.department) continue;
    if (record.metric !== 'student_count') continue;
    if (!record.id || !record.department || !record.fileName || !record.table || !Number.isInteger(record.page) || record.page < 1) {
      throw new Error('سجل إحصائي ناقص أو بدون مصدر صالح.');
    }
    if (!['male', 'female'].includes(record.gender) || (record.value !== null && (!Number.isSafeInteger(record.value) || record.value < 0))) {
      throw new Error('قيمة العدد أو الجنس غير صالحة.');
    }
    const previous = unique.get(record.id);
    if (previous) {
      if (JSON.stringify(previous) !== JSON.stringify(record)) throw new Error('معرّف سجل مكرر ببيانات مختلفة.');
      continue;
    }
    const cell = JSON.stringify([record.department, record.gender]);
    if (cells.has(cell)) throw new Error('أكثر من سجل لنفس القسم والجنس والإحصائية. يلزم حل التكرار قبل الجمع.');
    cells.add(cell);
    unique.set(record.id, record);
  }
  const grouped = new Map<string, DepartmentStatistics>();
  for (const record of unique.values()) {
    const row = grouped.get(record.department) ?? {
      department: record.department, male: null, female: null, total: null, sources: [],
    };
    row[record.gender] = record.value;
    row.sources.push(record);
    if (row.male !== null && row.female !== null) row.total = row.male + row.female;
    grouped.set(record.department, row);
  }
  const departments = [...grouped.values()].sort((a, b) => a.department.localeCompare(b.department, 'ar'));
  const sum = (field: 'male' | 'female' | 'total') => departments.length && departments.every(row => row[field] !== null)
    ? departments.reduce((total, row) => total + (row[field] as number), 0) : null;
  return {
    snapshot: query.snapshot,
    degree: query.degree,
    departments,
    // These totals cover the returned departments, whose coverage is explicit.
    totals: { male: sum('male'), female: sum('female'), total: sum('total') },
    status: departments.length === 0 ? 'no_data' : departments.some(row => row.total === null) ? 'partial' : 'available',
  };
}

export function compareYears(
  records: readonly MetricRecord[],
  query: { fromSnapshot: string; toSnapshot: string; degree: string; department?: string },
  allowedDocumentIds: readonly string[],
) {
  if (!query.fromSnapshot || query.fromSnapshot === query.toSnapshot) throw new Error('اختاري إحصائيتين مختلفتين للمقارنة.');
  const from = getStatistics(records, { ...query, snapshot: query.fromSnapshot }, allowedDocumentIds);
  const to = getStatistics(records, { ...query, snapshot: query.toSnapshot }, allowedDocumentIds);
  const names = [...new Set([...from.departments, ...to.departments].map(row => row.department))];
  const departments = names.map(department => {
    const before = from.departments.find(row => row.department === department);
    const after = to.departments.find(row => row.department === department);
    const comparable = before?.total != null && after?.total != null;
    const difference = comparable ? after.total! - before.total! : null;
    return {
      department, from: before?.total ?? null, to: after?.total ?? null, difference,
      percentageChange: comparable && before.total !== 0 ? difference! / before.total! * 100 : null,
      sources: [...(before?.sources ?? []), ...(after?.sources ?? [])],
    };
  });
  return { fromSnapshot: query.fromSnapshot, toSnapshot: query.toSnapshot, departments };
}
