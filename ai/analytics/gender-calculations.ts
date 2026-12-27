import { normalize } from './extract-records.ts';

export type GenderOperation = 'distribution' | 'difference' | 'comparison';
export interface GenderCalculation {
  operation: GenderOperation;
  countQuestion: string;
  allMajors: boolean;
  femaleFirst: boolean;
}

// A closed set of intents. Unknown dimensions and unrelated statistics must
// not silently become enrollment questions. Keep the scope and year intact.
export function parseGenderCalculation(question: string): GenderCalculation | undefined {
  const q = normalize(question).replace(/[؟?.!]+$/, '').trim()
    .replace(/(^|\s)الكور(?=\s*(?:لل|ل|الى|و|مقابل)\s*(?:ال)?اناث(?:\s|$))/u, '$1الذكور')
    .replace(/^(?:(?:لو سمحت|بدي|اعطيني|اعطني|احسبلي|احسب|احكيلي|ممكن|please|show me|calculate) )+/, '');
  if (/خريج|موظف|اعضاء|مدرس|مقبول|مستجد|علامات|معدل|جنسيه|اردني|وافد|(?:السنه|سنه) (?!20\d{2}|19\d{2})\S+|فصل دراسي|graduate|employee|staff|nationality|international|semester|(?:first|second|third|fourth|fifth|sixth)[ -]year|year [1-9]/.test(q)) return;
  const m = q.match(/^(?:(?:كم|ما|شو|ما هي|ما هو) )?(نسبه|نسب|النسبه|الفرق|فرق|قارن|مقارنه|توزيع|ratio|percentage|percentages|difference|compare|distribution)(?: (?:بين|of|between))?(?: (?:عدد|numbers? of))? (.+)$/u);
  if (!m) return;
  const [, op, rest] = m;
  const gender = '(?:ال)?(?:ذكور|اناث|طلاب|طالبات)|(?:male|female)(?: students?)?';
  const pair = new RegExp('^(' + gender + ')(?:\\s*(?:لل|ل|الى|مقابل|و|and|to|versus|vs\\.?)\\s*(' + gender + '))?(?: (?:في|لكل|حسب|من|ل|in|for|across|by) )?(.+)$', 'u');
  const match = rest.match(pair);
  if (!match) return;
  const [, first, second, rawScope] = match;
  const isFemale = (s: string) => /اناث|طالبات|female/.test(s);
  const operation: GenderOperation = /فرق|difference/.test(op) ? 'difference' : /قارن|مقارنه|compare/.test(op) ? 'comparison' : 'distribution';
  // "طلاب" by itself may mean all students, rather than males.
  if (/^ال?طلاب$|^طلاب$/.test(first) || (second && /^ال?طلاب$|^طلاب$/.test(second))) return;
  if (second && isFemale(first) === isFemale(second)) return;
  if (!second && operation !== 'distribution') return;
  const scope = rawScope.trim().replace(/^(?:the )?(major|program)(?: of)? /, 'تخصص ').replace(/^(?:the )?department(?: of)? /, 'قسم ');
  const all = scope.match(/^(?:(?:جميع|كل|كافه) (?:ال)?تخصصات|كل تخصص|التخصصات|الكليه|(?:مجموع |اجمالي )?الطلبه|(?:مجموع |اجمالي )?الطلاب|all majors|every major|each major|all programs|all students|(?:the )?college)(?:\s+(?:(?:في|عام|لعام|سنه|in|for) )?((?:19|20)\d{2}))?$/u);
  if (all) return { operation, allMajors: true, femaleFirst: isFemale(first), countQuestion: 'عدد الطلاب في كل تخصص' + (all[1] ? ' ' + all[1] : '') };
  // A named scope is kept exactly, and the existing resolver checks its label.
  if (!scope || /(?:ذكور|اناث|طالبات|\bfemale\b|\bmale\b)/u.test(scope) || /^(?:و|ل|الى|and|to)\b/u.test(scope) || /\d/.test(scope.replace(/(?:19|20)\d{2}$/,''))) return;
  return { operation, allMajors: false, femaleFirst: isFemale(first), countQuestion: 'عدد طلاب ' + scope };
}

export interface GenderCounts { male: number | null; female: number | null; total: number }
export function genderMetrics(c: GenderCounts) {
  if (c.male === null || c.female === null || ![c.male, c.female, c.total].every(n => Number.isSafeInteger(n) && n >= 0) || c.male + c.female !== c.total) return;
  return { male: c.male, female: c.female, total: c.total, maleShare: c.total ? (100 * (c.male / c.total)).toFixed(2) + '%' : 'غير قابلة للحساب', femaleShare: c.total ? (100 * (c.female / c.total)).toFixed(2) + '%' : 'غير قابلة للحساب', maleRatio: c.female ? (c.male / c.female).toFixed(2) + ' : 1' : 'غير قابلة للحساب', femaleRatio: c.male ? (c.female / c.male).toFixed(2) + ' : 1' : 'غير قابلة للحساب', difference: Math.abs(c.male - c.female) };
}

export function genderSummary(c: GenderCounts, operation: GenderOperation, femaleFirst: boolean, scope: string, citation: string): string[] | undefined {
  const m = genderMetrics(c);
  if (!m) return;
  const lines = [`${scope}: **${m.male}** ذكور و**${m.female}** إناث، من أصل **${m.total}** طالبًا وطالبة ${citation}.`];
  if (operation === 'distribution') {
    lines.push(`- الذكور من الإجمالي: **${m.maleShare}**.`, `- الإناث من الإجمالي: **${m.femaleShare}**.`, `- نسبة ${femaleFirst ? 'الإناث إلى الذكور' : 'الذكور إلى الإناث'}: **${femaleFirst ? m.femaleRatio : m.maleRatio}** ${citation}.`);
  } else {
    lines.push(m.difference === 0 ? `العددان متساويان ${citation}.` : `عدد ${m.male > m.female ? 'الذكور' : 'الإناث'} أكبر بفارق **${m.difference}** ${citation}.`);
  }
  return lines;
}
