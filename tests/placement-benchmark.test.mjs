import {test} from 'node:test';
import assert from 'node:assert/strict';
import {solvePlacement,evaluatePlacement,inspectPlacement,compareScores} from '../src/placement.ts';
import {makeTemplate,spatialSeats,effectiveZones,partnerKeys,neighborhood} from '../src/rooms.ts';
const randomFor=seed=>()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
function shuffle(arr,random){const copy=[...arr];for(let i=copy.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[copy[i],copy[j]]=[copy[j],copy[i]];}return copy;}
function fixture(seed,template){
  const random=randomFor(seed),layout=makeTemplate(template,6,3),all=spatialSeats(layout);
  // A known witness is constructed independently of the optimizer, then used
  // solely to generate consistent constraints, not supplied to the engine.
  const available=shuffle(all,random),used=available.slice(0,all.length-4);
  const owners=new Map(used.map((s,i)=>[s.key,i+1])),zone=effectiveZones(layout),partners=partnerKeys(layout);
  const students=used.map((s,i)=>({
    id:i+1,active:true,sex:i%3===0?'girl':i%3===1?'boy':'unknown',
    placement:zone.get(s.key)==='first'&&random()<0.8?'first_required':zone.get(s.key)!=='rest'&&random()<0.65?'front_required':'free',
    talk:i%6===0?'very_high':i%3===0?'high':'ordinary',
    solo:!owners.has(partners.get(s.key))&&random()<0.6?'required':'free'
  }));
  const relations=[];
  const set=new Set();
  function add(a,b,kind){
    const studentA=Math.min(a,b),studentB=Math.max(a,b),key=studentA+':'+studentB+':'+kind;
    if(!set.has(key)){set.add(key);relations.push({studentA,studentB,kind,strength:'required'});}
  }
  for(const s of used){const other=owners.get(partners.get(s.key));if(other&&other>owners.get(s.key)&&random()<0.55)add(owners.get(s.key),other,'pair');}
  const possible=[];
  for(let i=0;i<used.length;i++)for(let j=0;j<i;j++)if(neighborhood(used[i],used[j])==='far')possible.push([i+1,j+1]);
  for(const [a,b] of shuffle(possible,random).slice(0,Math.min(14,possible.length)))add(a,b,'avoid_near');
  const locks=shuffle(used,random).slice(0,3).map(s=>({studentId:owners.get(s.key),seatKey:s.key}));
  return {input:{layout,students,relations,locks,settings:{talkative:true,mixedPairs:true,generalMix:true}},witness:used.map((s,i)=>({studentId:i+1,seatKey:s.key}))};
}
test('banc de 18 classes fictives : une solution témoin connue, jamais transmise au moteur',()=>{
  let failures=[];
  for(let i=1;i<=18;i++){
    const template=['doubleRows','u','islands'][i%3],{input,witness}=fixture(i*113,template);
    const valid=evaluatePlacement(input,witness);assert.equal(valid.report.required.violated,0);
    assert.deepEqual(inspectPlacement(input).proofs,[]);
    const found=solvePlacement(input,{seed:i*71,timeMs:10000,maxEvaluations:25000,exactLimit:0});
    assert.equal(found.report.placed,input.students.length);
    assert.equal(new Set(found.entries.map(e=>e.seatKey)).size,found.entries.length);
    assert.equal(compareScores(found.score,evaluatePlacement(input,found.entries).score),0);
    if(found.feasibility!=='satisfied')failures.push({i,template,remaining:found.report.required.violated,issues:found.report.issues.filter(x=>x.strength==='required')});
  }
  assert.deepEqual(failures,[]);
});
