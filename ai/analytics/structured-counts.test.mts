import assert from 'node:assert/strict';
import {test} from 'node:test';
import {answerStructuredCount} from './structured-counts.ts';
import {tableLayout,type StructuredTable} from './table-layout.ts';

function band(id='a', year='2024-2025', delta=0):StructuredTable{
  // Deliberately rearrange columns; grand total, degree and gender aren't at fixed indexes.
  const rows=[
    ['ذكور','70','20','مجموع الكلية','50','2','72'],
    ['إناث','40','15','مجموع الكلية','25','3','43'],
    ['المجموع','110','35','مجموع الكلية','75','5','115'],
    ['ذكور','12','5','الأمن السيبراني','7','0','12'],
    ['إناث','8','3','الأمن السيبراني','5','0','8'],
    ['المجموع','20','8','الأمن السيبراني','12','0','20'],
  ];
  if(delta){rows[0][1]=String(70+delta);rows[0][4]=String(50+delta);rows[0][6]=String(72+delta);rows[2][1]=String(110+delta);rows[2][4]=String(75+delta);rows[2][6]=String(115+delta);}
  return {metric:'table_layout_v1',id,documentId:id,fileName:'أعداد طلبة '+year+'.pdf',location:'صفحة 5',caption:'أعداد الطلبة',
    headers:[[],['بكالوريوس','المجموع'],['بكالوريوس','س 1'],[],['بكالوريوس','س 2'],['ماجستير'],[]],
    rows:rows.map((r,i)=>({row:i+2,...(i%3===0?{genderColumn:1}:{}),cells:r.map((value,j)=>({column:j+1,value}))}))};
}
test('counts from checked hierarchical gender rows without fixed columns',()=>{
 const t=band();
 const b=answerStructuredCount('كم عدد طلاب البكالوريوس',[t],['a']);
 assert.equal(b?.status,'answered');assert.match(b!.answer,/110/);assert.match(b!.sources[0].text,/عمود 2/);
 assert.match(answerStructuredCount('كم عدد اناث الامن السيبراني',[t],['a'])!.answer,/8/);
 assert.match(answerStructuredCount('كم عدد طلاب الكلية',[t],['a'])!.answer,/115/);
 assert.match(answerStructuredCount('كم عدد طالبات البكالوريوس',[t],['a'])!.answer,/40/);
 assert.equal(answerStructuredCount('كم عدد طلاب البكالوريوس',[t],['hidden']),undefined);
});
test('rejects wrong totals and avoids invented dimensions or multiple snapshots',()=>{
 const bad=band();bad.rows[2].cells[1].value='999';
 assert.equal(answerStructuredCount('كم عدد طلاب البكالوريوس',[bad],['a']),undefined);
 const t=band();
 assert.equal(answerStructuredCount('كم عدد طلاب البكالوريوس غير الأردنيين',[t],['a']),undefined);
 assert.equal(answerStructuredCount('كم عدد طلاب قسم الأمن السيبراني',[t],['a']),undefined);
 assert.equal(answerStructuredCount('كم عدد طلاب البكالوريوس السنة الأولى',[t],['a']),undefined);
 const other=band('b','2025-2026',10);
 assert.equal(answerStructuredCount('كم عدد طلاب البكالوريوس',[t,other],['a','b'])?.status,'insufficient_evidence');
 const conflict=band('c','2024-2025',20);
 assert.equal(answerStructuredCount('كم عدد طلاب البكالوريوس',[t,conflict],['a','c'])?.status,'insufficient_evidence');
 assert.match(answerStructuredCount('قارن عدد طلاب البكالوريوس',[t,other],['a','b'])!.answer,/الفرق: \*\*10\*\*/);
});
test('supports explicit gender columns and degree row labels independently of order',()=>{
 const layout=tableLayout([
  ['عدد الإناث','الدرجة الأكاديمية','التخصص','المجموع','عدد الذكور'].map(text=>({text,isHeader:true})),
  ['13','بكالوريوس','مجموع الكلية','30','17'].map(text=>({text})),
  ['4','بكالوريوس','علم البيانات','9','5'].map(text=>({text})),
 ])!;
 const t:StructuredTable={...layout,metric:'table_layout_v1',id:'flat',documentId:'flat',fileName:'أعداد طلاب 2025.xlsx',location:'Sheet 1',caption:'أعداد الطلبة'};
 assert.match(answerStructuredCount('كم عدد طالبات البكالوريوس',[t],['flat'])!.answer,/13/);
 assert.match(answerStructuredCount('كم عدد طلاب البكالوريوس علم البيانات',[t],['flat'])!.answer,/9/);
 assert.equal(answerStructuredCount('كم عدد طلاب الماجستير',[t],['flat']),undefined);
});

test('structured gender calculations keep all three coordinates and reject conflicting periods',async()=>{
 const {answerStructuredGender}=await import('./structured-counts.ts');
 const t=band();
 const result=answerStructuredGender('كم نسبة الذكور للاناث في تخصص الأمن السيبراني',[t],['a']);
 assert.equal(result?.status,'answered');assert.match(result!.answer,/60.00%/);assert.match(result!.answer,/1.50 : 1/);
 assert.equal(result!.sources.length,3);
 assert.equal(answerStructuredGender('كم نسبة الذكور للاناث في الكلية',[t,band('b','2025-2026',10)],['a','b'])?.status,'insufficient_evidence');
 assert.equal(answerStructuredGender('كم نسبة الذكور للاناث في الكلية',[t],['hidden']),undefined);
});
