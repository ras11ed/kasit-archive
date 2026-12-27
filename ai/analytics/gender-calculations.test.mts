import assert from 'node:assert/strict';
import {test} from 'node:test';
import {parseGenderCalculation, genderMetrics, genderSummary} from './gender-calculations.ts';

test('recognizes Arabic and English gender calculations and preserves scope', () => {
  assert.equal(parseGenderCalculation('كم نسبة الكور للاناث في الكلية')?.allMajors, true);
  assert.equal(parseGenderCalculation('كم نسبة الذكور للاناث في جميع التخصصات')?.countQuestion, 'عدد الطلاب في كل تخصص');
  assert.equal(parseGenderCalculation('كم الفرق بين الذكور والاناث في تخصص علم البيانات 2025')?.countQuestion, 'عدد طلاب تخصص علم البيانات 2025');
  assert.equal(parseGenderCalculation('قارن الإناث والذكور في الكلية')?.operation,'comparison');
  assert.equal(parseGenderCalculation('ratio of female to male students across all majors')?.femaleFirst,true);
  assert.equal(parseGenderCalculation('كم نسبة الذكور غير الأردنيين للإناث في كل تخصص'),undefined);
  assert.equal(parseGenderCalculation('كم نسبة الذكور للإناث سنة اولى في تخصص علم البيانات'),undefined);
});
test('uses exact totals, handles zero and incomplete evidence without invented values', () => {
  const m=genderMetrics({male:1729,female:1268,total:2997})!;
  assert.equal(m.maleShare,'57.69%');assert.equal(m.femaleShare,'42.31%');assert.equal(m.maleRatio,'1.36 : 1');assert.equal(m.difference,461);
  assert.equal(genderMetrics({male:20,female:null,total:20}),undefined);
  assert.equal(genderMetrics({male:20,female:2,total:20}),undefined);
  assert.equal(genderMetrics({male:20,female:0,total:20})?.maleRatio,'غير قابلة للحساب');
  assert.equal(genderMetrics({male:0,female:0,total:0})?.maleShare,'غير قابلة للحساب');
  assert.match(genderSummary({male:3,female:7,total:10},'difference',false,'طلاب','[1]')!.join(' '),/الإناث أكبر بفارق \*\*4\*\*/);
});
