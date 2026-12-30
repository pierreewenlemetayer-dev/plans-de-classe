import test from 'node:test';
import assert from 'node:assert/strict';
import {validYear,yearLabel,suggestedYear,nextYear} from '../src/school-year.ts';
test('year: local date is merely a suggestion, September transition',()=>{
 assert.equal(suggestedYear(new Date(2027,7,31)),2026);
 assert.equal(suggestedYear(new Date(2027,8,1)),2027);
 assert.equal(nextYear(2026,new Date(2027,0,1)),2027);
 assert.equal(nextYear(2024,new Date(2027,8,1)),2027);
 assert.equal(nextYear(null,new Date(2027,8,1)),2027);
 assert.equal(yearLabel(2026),'2026–2027');
 assert.equal(yearLabel(null),'Non renseignée');
});
test('year: reject non-integers and impossible data',()=>{
 for(const bad of [null,undefined,0,1899,9999,2026.5,'2026',NaN,Infinity])assert.equal(validYear(bad),false);
 for(const good of [1900,2026,9998])assert.equal(validYear(good),true);
});
