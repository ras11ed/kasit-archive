import { normalize, genderOf, parseCount, OTHER_POPULATION } from './extract-records.ts';
import type { AnalyticsAnswer } from './agent.ts';
import type { StructuredTable, TableLayout } from './table-layout.ts';
import { parseGenderCalculation, genderMetrics, genderSummary } from './gender-calculations.ts';

type Degree = 'all' | 'bachelor' | 'master' | 'doctorate' | 'diploma';
type Gender = 'male' | 'female' | 'total';
type Row = TableLayout['rows'][number];
type Cell = Row['cells'][number];
const digits = (s: string) => s.replace(/[٠-٩]/gu, d => String(d.charCodeAt(0) - 0x0660))
  .replace(/[۰-۹]/gu, d => String(d.charCodeAt(0) - 0x06f0));
const norm = (s: string) => normalize(digits(s)).replace(/[_]/g, ' ').replace(/\s+/g, ' ').trim();
const yearRange = /((?:19|20)\d{2})\s*[-–—/]\s*((?:19|20)\d{2})/g;
const names: Record<Degree,string> = { all:'جميع الدرجات', bachelor:'البكالوريوس', master:'الماجستير', doctorate:'الدكتوراه', diploma:'الدبلوم' };
const genderNames: Record<Gender,string> = { male:'الذكور', female:'الإناث', total:'الإجمالي' };

// Allow recognized degree words and a single adjacent OCR transposition only.
// No column number or report-specific title is assumed.
function degreeOf(label: string): Degree | undefined {
  const n=norm(label);
  if (/بكالوريوس|بكالورويس|bachelor/.test(n)) return 'bachelor';
  if (/ماجستير|master/.test(n)) return 'master';
  if (/دكتورا[ههة]|دكتوراه|doctorate|doctoral|\bphd\b/.test(n)) return 'doctorate';
  if (/دبلوم|diploma/.test(n)) return 'diploma';
}
const totalLabel = (s:string) => /^(?:مج|المجموع|مجموع|الاجمالي|اجمالي|total|grand total)$/.test(norm(s));
const collegeLabel = (s:string) => /^(?:مجموع الكليه|اجمالي الكليه|الكليه|college total|faculty total|grand total)$/.test(norm(s));
const departmentLabel = (s:string) => /^(?:مجموع القسم|اجمالي القسم|department total)/.test(norm(s));
const exact = (s:string) => norm(s).replace(/^ال(?=[\p{L}])/u,'');
const aliases: Record<string,string> = {
  'cybersecurity':'امن السيبراني','cyber security':'امن السيبراني','data science':'علم البيانات',
  'computer science':'علم الحاسوب','artificial intelligence':'ذكاء الاصطناعي',
};
function sameName(question:string,label:string) {
  const key=exact(label);
  const text=norm(question);
  if(!key || key.length<3)return false;
  return (' '+text+' ').includes(' '+norm(label)+' ') || (' '+text+' ').includes(' '+key+' ') ||
    Object.entries(aliases).some(([english,arabic])=>(' '+text+' ').includes(' '+english+' ') && exact(arabic)===key);
}
function periodOf(t:StructuredTable) {
  const text=digits(t.fileName+' '+t.caption);
  const ranges=[...text.matchAll(yearRange)].map(m=>[Number(m[1]),Number(m[2])])
    .filter(([a,b])=>Math.abs(a-b)===1).map(([a,b])=>Math.min(a,b)+'–'+Math.max(a,b));
  const unique=[...new Set(ranges)];
  if(unique.length===1)return unique[0];
  if(unique.length>1)return;
  const years=[...new Set(text.match(/(?:19|20)\d{2}/g)??[])];
  return years.length===1?years[0]:undefined;
}
export function isStructuredCountQuestion(question:string) {
  const q=norm(question);
  return /كم|عدد|اعداد|how many|number of|count|قارن|مقارن|compare/.test(q) &&
    (/طلاب|طلبه|طالب|student|enrol|اناث|ذكور|female|male/.test(q) || !!degreeOf(q)) &&
    !/خريج|موظف|مقبول|مستجد|علامات|نسب|معدل|اعلى|اقل|اكثر|جنسيه|اردني|وافد|السنه الاولي|السنه الثانيه|السنه الثالثه|السنه الرابعه|سنه اولي|سنه ثانيه|سنه ثالثه|سنه رابعه|فصل دراسي|percentage|graduate|employee|rank|nationality|international|semester|first.year|second.year/.test(q);
}
type Fact={t:StructuredTable; period?:string; label:string; gender:Gender; degree:Degree; value:number; row:number; columns:number[]};
function number(rows:Row[], col:number):number[]|undefined {
  const values=rows.map(r=>{
    const c=r.cells.find(c=>c.column===col);
    if(!c || c.columnSpan || c.rowSpan || (c.origin && c.origin[0]!==r.row))return;
    const n=parseCount(c.value);return typeof n==='number'&&Number.isSafeInteger(n)&&n>=0?n:undefined;
  });
  return values.every((n):n is number=>n!==undefined)?values:undefined;
}
function reconciles(values:number[]) { return values.length===3 && values[0]+values[1]===values[2]; }
// A subtotal may be explicitly labelled, or uniquely proven by reconciling
// its children independently in each male/female/total row.
function summarize(t:StructuredTable, rows:Row[], columns:number[]) {
  if(!columns.length)return;
  const v=columns.map(c=>({c,values:number(rows,c)}));
  if(v.some(x=>!x.values || !reconciles(x.values)))return;
  const valid=v as {c:number;values:number[]}[];
  if(valid.length===1){
    const path=t.headers[valid[0].c-1]??[];
    if(path.some(h=>/^(?:س|سنه|year|yr)\s*\d+$/i.test(norm(h)))&&!path.some(totalLabel))return;
    return {values:valid[0].values,columns:[valid[0].c]};
  }
  const explicit=valid.filter(x=>totalLabel(t.headers[x.c-1]?.at(-1)??''));
  if(explicit.length>1)return;
  const matching=valid.filter(x=>valid.every(y=>y.c===x.c || y.values.length===3)&&
    x.values.every((n,i)=>n===valid.filter(y=>y.c!==x.c).reduce((sum,y)=>sum+y.values[i],0)));
  const candidates=explicit.length?matching.filter(x=>x.c===explicit[0].c):matching;
  if(candidates.length===1)return {values:candidates[0].values,columns:[candidates[0].c]};
  if(!explicit.length && valid.every(x=>x.values.every(n=>n===0)))return {values:[0,0,0],columns};
}
function factsFromBands(t:StructuredTable):Fact[] {
  if(OTHER_POPULATION.test(norm(t.fileName+' '+t.caption)) ||
     !/طالب|طلاب|طلبه|student|enrol|مسجل/.test(norm(t.fileName+' '+t.caption))) return [];
  const facts:Fact[]=[];
  const degreeGroups=new Map<Degree,number[]>();
  for(const [i,path] of t.headers.entries()){
    const matches=[...new Set(path.map(degreeOf).filter((x):x is Degree=>!!x))];
    if(matches.length!==1)continue;
    const d=matches[0];const list=degreeGroups.get(d)??[];list.push(i+1);degreeGroups.set(d,list);
  }
  for(let i=0;i+2<t.rows.length;i++){
    const a=t.rows[i];if(!a.genderColumn)continue;
    const band=t.rows.slice(i,i+3);
    const sex=band.map(r=>genderOf((r.cells.find(c=>c.column===a.genderColumn)?.value??'').replace(/\s/g,'')));
    if(sex.join(',')!=='male,female,total')continue;
    const labels=a.cells.filter(c=>c.column!==a.genderColumn&&/\p{L}/u.test(c.value)&&!degreeOf(c.value));
    const name=labels.length===1?labels[0].value:a.group;
    if(!name || labels.length>1)continue;
    if(band.some(r=>r.cells.some(c=>labels.some(l=>l.column===c.column)&&norm(c.value)!==norm(name))))continue;
    const stats=new Map<Degree,{values:number[];columns:number[]}>();
    for(const [d,cols] of degreeGroups){
      if(d==='diploma'){
        const subgroups=new Map<string,number[]>();
        for(const col of cols){
          const primary=t.headers[col-1].find(h=>degreeOf(h)==='diploma')!;
          const list=subgroups.get(norm(primary))??[];list.push(col);subgroups.set(norm(primary),list);
        }
        const subtotals=[...subgroups.values()].map(group=>summarize(t,band,group));
        if(subtotals.every(x=>!!x)){
          stats.set(d,{values:[0,1,2].map(j=>subtotals.reduce((sum,x)=>sum+x!.values[j],0)),columns:subtotals.flatMap(x=>x!.columns)});
        }
      }else{const s=summarize(t,band,cols);if(s)stats.set(d,s);}
    }
    // A grand total must reconcile with every recognized degree subtotal.
    if(stats.size && stats.size===degreeGroups.size){
      const used=new Set([...degreeGroups.values()].flat());
      const grand=a.cells.filter(c=>!used.has(c.column)&&c.column!==a.genderColumn &&
        !labels.some(l=>l.column===c.column)).flatMap(c=>{
        const v=number(band,c.column);
        return v&&reconciles(v)&&v.every((n,j)=>n===[...stats.values()].reduce((sum,x)=>sum+x.values[j],0))
          ? [{values:v,columns:[c.column]}]:[];
      });
      if(grand.length===1)stats.set('all',grand[0]);
    }
    for(const [degree,s] of stats)for(const [j,gender] of (['male','female','total'] as const).entries()){
      facts.push({t,period:periodOf(t),label:name,degree,gender,value:s.values[j],row:band[j].row,columns:s.columns});
    }
    i+=2;
  }
  return facts;
}
/** Explicit gender columns and explicit major/college labels in flat tables.
 * This supports a different layout without relying on row or column numbers.
 */
function factsFromColumns(t:StructuredTable):Fact[] {
  const context=norm(t.fileName+' '+t.caption);
  if(OTHER_POPULATION.test(context)||!/طالب|طلاب|طلبه|student|enrol|مسجل/.test(context))return [];
  const leaf=t.headers.map(h=>norm(h.at(-1)??''));
  const labelCols=leaf.flatMap((h,i)=>/^(?:اسم )?(?:ال)?(?:تخصص|برنامج|قسم|كليه)$|^(major|program|department|college)( name)?$/.test(h)?[i+1]:[]);
  if(labelCols.length!==1)return [];
  const degreeCols=leaf.flatMap((h,i)=>/^(?:ال)?درجه(?: الاكاديميه)?$|^degree(?: level)?$/.test(h)?[i+1]:[]);
  if(degreeCols.length>1)return [];
  const groups=new Map<Degree,Partial<Record<Gender,number[]>>>();
  for(const [i,h] of leaf.entries()){
    const tag=/^(?:عدد )?(?:ال)?ذكور$|^males?( students)?$/.test(h)?'male':
      /^(?:عدد )?(?:ال)?اناث$|^females?( students)?$/.test(h)?'female':
      /^(?:ال)?(?:مجموع|اجمالي|عدد)(?: (?:ال)?(?:طلاب|طلبه))?$|^(total|total students|student count)$/.test(h)?'total':undefined;
    if(!tag)continue;
    const ds=[...new Set(t.headers[i].map(degreeOf).filter((x):x is Degree=>!!x))];
    if(ds.length>1)continue;
    const d=ds[0]??'all';
    const g=groups.get(d)??{};g[tag]=[...(g[tag]??[]),i+1];groups.set(d,g);
  }
  const facts:Fact[]=[];
  for(const row of t.rows){
    const label=row.cells.find(c=>c.column===labelCols[0])?.value;
    if(!label||!/\p{L}/u.test(label))continue;
    const explicitDegree=degreeCols.length?degreeOf(row.cells.find(c=>c.column===degreeCols[0])?.value??''):undefined;
    if(degreeCols.length&&!explicitDegree)continue;
    for(const [d,g] of groups){
      if(explicitDegree&&d!=='all'&&d!==explicitDegree)continue;
      const cols=(['male','female','total'] as const).map(k=>g[k]);
      if(cols.some(x=>x?.length!==1))continue;
      const c=cols.map(x=>x![0]);
      const raw=c.map(col=>number([row],col)?.[0]);
      if(raw.some(x=>x===undefined)||!reconciles(raw as number[]))continue;
      const degree=explicitDegree??d;
      // A document explicitly limited to one degree is not an all-degree statistic.
      const contextDegree=degreeOf(context);
      const resolved=degree==='all'&&contextDegree?contextDegree:degree;
      (['male','female','total'] as const).forEach((gender,j)=>{
        facts.push({t,period:periodOf(t),label,gender,degree:resolved,value:raw[j]!,row:row.row,columns:[c[j]]});
      });
    }
  }
  return facts;
}
function unavailable(message:string):AnalyticsAnswer{
  return {status:'insufficient_evidence',answer:message,sources:[],steps:['structuredStatistics']};
}
export function answerStructuredCount(question:string,tables:readonly StructuredTable[],allowedIds:readonly string[]):AnalyticsAnswer|undefined{
  if(!isStructuredCountQuestion(question))return;
  const allowed=new Set(allowedIds),q=norm(question);
  const requestedDegrees=(['bachelor','master','doctorate','diploma'] as const).filter(d=>degreeOf(
    (d==='bachelor'?'بكالوريوس':d==='master'?'ماجستير':d==='doctorate'?'دكتوراه':'دبلوم'))===d&&
    (d==='bachelor'?/بكالور|bachelor/.test(q):d==='master'?/ماجستير|master/.test(q):d==='doctorate'?/دكتور|phd|doctoral/.test(q):/دبلوم|diploma/.test(q)));
  if(requestedDegrees.length>1)return unavailable('حدد درجة أكاديمية واحدة أو اسأل عن كل درجة منفصلة.');
  const degree:Degree=requestedDegrees[0]??'all';
  const female=/اناث|طالبات|\bfemales?\b/.test(q),male=/ذكور|\bmales?\b/.test(q);
  if(female&&male&&!/اجمالي|مجموع|total/.test(q))return;
  if(/(?:^|\s)(?:قسم|department)(?:\s|$)/.test(q))return;
  const gender:Gender=female&&!male?'female':male&&!female?'male':'total';
  const all=tables.filter(t=>allowed.has(t.documentId)).flatMap(t=>[...factsFromBands(t),...factsFromColumns(t)]);
  const named=[...new Set(all.filter(f=>!collegeLabel(f.label)&&!departmentLabel(f.label)).map(f=>f.label))]
    .filter(label=>sameName(q,label));
  if(named.length>1)return unavailable('حدد تخصصًا واحدًا، أو اطلب مقارنة محددة.');
  if(!named.length&&/تخصص|برنامج|major|program|قسم|department|امن السيبراني|علم البيانات|cybersecurity|data science/.test(q))return;
  let facts=all.filter(f=>f.degree===degree&&f.gender===gender&&(named.length?norm(f.label)===norm(named[0]):collegeLabel(f.label)));
  // Never add totals across distinct documents or overlapping snapshots.
  const years=[...new Set(q.match(/(?:19|20)\d{2}/g)??[])];
  if(years.length)facts=facts.filter(f=>f.period&&years.some(y=>f.period!.includes(y)));
  if(!facts.length)return;
  const periods=[...new Set(facts.map(f=>f.period??''))];
  const comparing=/قارن|مقارن|compare/.test(q);
  if(comparing&&periods.length!==2)return unavailable('المقارنة تحتاج فترتين موثقتين ومختلفتين.');
  if(!comparing&&periods.length>1)return unavailable('حدد السنة المطلوبة. الفترات المتاحة: '+periods.map(p=>p||'غير محددة').join('، '));
  if(!comparing&&years.length>1&&!facts.every(f=>years.every(y=>f.period?.includes(y))))return unavailable('حدد فترة واحدة، أو اطلب مقارنة بين فترتين.');
  const chosen:Fact[]=[];
  for(const p of periods){
    const same=facts.filter(f=>(f.period??'')===p);
    if(new Set(same.map(f=>f.value)).size!==1)return unavailable('توجد أعداد متعارضة لنفس الفترة؛ لا يمكن اختيار رقم دون مراجعة المصدر.');
    chosen.push(same[0]);
  }
  chosen.sort((a,b)=>(a.period??'').localeCompare(b.period??''));
  const sources=chosen.map((f,i)=>({reference:i+1,documentId:f.t.documentId,fileName:f.t.fileName,location:f.t.location,
    text:f.label+' · '+names[f.degree]+' · '+genderNames[f.gender]+' · صف '+f.row+'، عمود '+f.columns.join('، ')+' = '+f.value}));
  const label=named[0]??'الكلية';
  const lines=chosen.map((f,i)=>label+'، '+names[degree]+'، '+genderNames[gender]+'، الفترة '+(f.period??'غير محددة')+': **'+f.value+'** ['+(i+1)+'].');
  if(comparing)lines.push('الفرق: **'+(chosen[1].value-chosen[0].value)+'** [1] [2].');
  return {status:'answered',answer:lines.join('\n'),sources,steps:['structuredStatistics']};
}


/** Calculate only from all three reconciled observations in one approved table.
 * Never divide a retrieved fragment or join numerators from different reports.
 */
export function answerStructuredGender(question: string, tables: readonly StructuredTable[], allowedIds: readonly string[]): AnalyticsAnswer | undefined {
  const calculation = parseGenderCalculation(question);
  if (!calculation) return;
  const q = norm(question), allowed = new Set(allowedIds);
  if (/قسم|department/.test(q)) return;
  const requested = (['bachelor','master','doctorate','diploma'] as const).filter(d =>
    d === 'bachelor' ? /بكالور|bachelor/.test(q) : d === 'master' ? /ماجستير|master/.test(q) : d === 'doctorate' ? /دكتور|phd|doctoral/.test(q) : /دبلوم|diploma/.test(q));
  if (requested.length > 1) return unavailable('حدد درجة أكاديمية واحدة.');
  const degree = requested[0] ?? 'all';
  const years = [...new Set(q.match(/(?:19|20)\d{2}/g) ?? [])];
  const all = tables.filter(t => allowed.has(t.documentId)).flatMap(t => [...factsFromBands(t), ...factsFromColumns(t)]);
  const scopeName = norm(calculation.countQuestion).replace(/^عدد طلاب /, '').replace(/^(?:تخصص|برنامج) /, '')
    .replace(/ (?:في |لعام |عام |سنه |in |for )?(?:19|20)\d{2}$/, '')
    .replace(/^(?:ال)?(?:بكالوريوس|ماجستير|دكتوراه|دبلوم) /, '')
    .replace(/ (?:ال|لل)?(?:بكالوريوس|ماجستير|دكتوراه|دبلوم)$/, '').trim();
  const scopeKey = exact(aliases[scopeName] ?? scopeName);
  const namesFound = [...new Set(all.filter(f => !collegeLabel(f.label) && !departmentLabel(f.label)).map(f => f.label))].filter(label => exact(label) === scopeKey);
  if (namesFound.length > 1) return unavailable('حدد تخصصًا واحدًا لإجراء الحساب.');
  if (!calculation.allMajors && namesFound.length !== 1) return;
  const groups = new Map<string, Fact[]>();
  for (const f of all) {
    if (f.degree !== degree || (calculation.allMajors ? !collegeLabel(f.label) : norm(f.label) !== norm(namesFound[0])) || (years.length && !years.every(y => f.period?.includes(y)))) continue;
    const key = JSON.stringify([f.t.documentId, f.t.id, f.period, norm(f.label)]);
    const list = groups.get(key) ?? [];
    list.push(f); groups.set(key, list);
  }
  const candidates: { facts: Fact[]; summary: string[]; key: string }[] = [];
  for (const group of groups.values()) {
    const selected = (['male','female','total'] as const).map(g => group.filter(f => f.gender === g));
    if (selected.some(items => items.length !== 1)) return unavailable('لا يمكن التحقق من القيم أو توجد سجلات مكررة في الجدول.');
    const facts = selected.map(items => items[0]);
    const counts = { male: facts[0].value, female: facts[1].value, total: facts[2].value };
    if (!genderMetrics(counts)) return unavailable('القيم ناقصة أو المجاميع غير متطابقة.');
    const label = calculation.allMajors ? 'إجمالي الكلية' : facts[0].label;
    const summary = genderSummary(counts, calculation.operation, calculation.femaleFirst,
      label + '، ' + names[degree] + '، الفترة ' + (facts[0].period ?? 'غير محددة'), '[1] [2] [3]')!;
    candidates.push({facts, summary, key: JSON.stringify([facts[0].period, counts])});
  }
  if (!candidates.length) return;
  if (new Set(candidates.map(c => c.key)).size !== 1) return unavailable('توجد فترات أو أعداد مختلفة؛ حدّد الفترة أو المستند المطلوب.');
  const {facts, summary} = candidates[0];
  return {status:'answered', answer:summary.join('\n'), steps:['structuredStatistics','genderCalculation'], sources:facts.map((f,i)=>({reference:i+1, documentId:f.t.documentId,fileName:f.t.fileName,location:f.t.location,text:f.label+' · '+names[f.degree]+' · '+genderNames[f.gender]+' · صف '+f.row+'، عمود '+f.columns.join('، ')+' = '+f.value}))};
}
