import {test} from 'node:test';
import assert from 'node:assert/strict';
import {solvePlacement,searchPlacement,evaluatePlacement,inspectPlacement,compareScores,PlacementError} from '../src/placement.ts';
import {makeTemplate,newItem,spatialSeats,effectiveZones,partnerKeys,neighborhood} from '../src/rooms.ts';

const pupil=(id,changes={})=>({id,active:true,sex:'unknown',placement:'free',talk:'ordinary',solo:'free',...changes});
const relation=(studentA,studentB,kind,strength='required')=>({studentA,studentB,kind,strength});
const opt={seed:123,timeMs:10000,maxEvaluations:60000};
const available=l=>spatialSeats(l).filter(s=>!s.blocked);
const at=(result,id)=>result.entries.find(e=>e.studentId===id).seatKey;
const entry=(studentId,seatKey)=>({studentId,seatKey});
function invariant(input,result){
  const active=input.students.filter(s=>s.active),seats=available(input.layout).map(s=>s.key);
  assert.equal(result.entries.length,active.length);
  assert.deepEqual(result.entries.map(e=>e.studentId).sort((a,b)=>a-b),active.map(s=>s.id).sort((a,b)=>a-b));
  const placed=result.entries.filter(e=>e.seatKey!==null);
  assert.equal(placed.length,Math.min(active.length,seats.length));
  assert.equal(new Set(placed.map(e=>e.seatKey)).size,placed.length);
  assert.ok(placed.every(e=>seats.includes(e.seatKey)));
  for(const l of input.locks??[])assert.equal(at(result,l.studentId),l.seatKey);
  const recomputed=evaluatePlacement(input,result.entries);
  assert.equal(compareScores(result.score,recomputed.score),0);
  assert.deepEqual(result.report,recomputed.report);
  for(const priority of ['required','preferred']){
    const c=result.report[priority];assert.equal(c.total,c.satisfied+c.violated+c.unassessed);
  }
  assert.equal(result.score[1],result.report.required.violated+result.report.required.unassessed);
  assert.equal(result.score[3],result.report.preferred.violated+result.report.preferred.unassessed);
}
function rowLayout(){
  // First rank pair, one distant double table, then another behind.
  return {width:30,height:30,nextItemId:5,items:[
    newItem(1,'board',10,1),newItem(2,'double',2,5),
    newItem(3,'double',16,5),newItem(4,'double',2,18)
  ]};
}

test('recherche exacte : verrou, binôme, élève seul, séparation, premier rang',()=>{
  const layout=rowLayout();
  const input={layout,students:[pupil(1,{placement:'first_required'}),pupil(2),pupil(3,{solo:'required'}),pupil(4,{placement:'first_required'}),pupil(99,{active:false})],
    relations:[relation(1,2,'pair'),relation(1,3,'avoid_near'),relation(1,99,'pair')],
    locks:[{studentId:4,seatKey:'3:0'}]};
  const result=solvePlacement(input,opt);invariant(input,result);
  assert.equal(result.method,'exact');assert.equal(result.optimal,true);assert.equal(result.feasibility,'satisfied');
  assert.equal(result.report.required.total,5);
  assert.equal(partnerKeys(layout).get(at(result,1)),at(result,2));
  assert.equal(result.report.required.violated,0);
});
test('contraintes matérielles : doublon, place bloquée, verrous, salle chevauchante et capacité',()=>{
  const layout=makeTemplate('doubleRows',1,1);const s=available(layout);layout.items.find(i=>i.kind==='double').seats[1].blocked=true;
  const input={layout,students:[pupil(1),pupil(2)],relations:[]};
  const expectCode=(action,code)=>assert.throws(action,e=>e instanceof PlacementError&&e.code===code);
  expectCode(()=>solvePlacement(input,opt),'capacity');
  assert.equal(inspectPlacement(input).capacity,1);assert.ok(inspectPlacement(input).warnings.some(w=>w.includes('Capacité')));
  expectCode(()=>evaluatePlacement(input,[entry(1,s[0].key),entry(2,s[0].key)]),'assignment');
  expectCode(()=>evaluatePlacement(input,[entry(1,s[1].key)]),'assignment');
  expectCode(()=>evaluatePlacement(input,[entry(99,s[0].key)]),'assignment');
  expectCode(()=>evaluatePlacement(input,[entry(1,s[0].key),entry(1,null)]),'assignment');
  expectCode(()=>solvePlacement({...input,allowPartial:true,locks:[{studentId:1,seatKey:s[1].key}]},opt),'lock');
  expectCode(()=>solvePlacement({...input,allowPartial:true,locks:[{studentId:1,seatKey:s[0].key},{studentId:2,seatKey:s[0].key}]},opt),'lock');
  const overlap=makeTemplate('doubleRows',1,2);const tables=overlap.items.filter(i=>i.kind==='double');tables[1].x=tables[0].x;
  expectCode(()=>solvePlacement({...input,layout:overlap},opt),'layout');
});
test('capacité partielle explicitement autorisée : banc, verrou et relation non évaluée',()=>{
  const layout=makeTemplate('doubleRows',1,1);
  const input={layout,students:[pupil(1),pupil(2),pupil(3)],relations:[relation(1,2,'pair'),relation(1,3,'pair')],locks:[{studentId:1,seatKey:'3:0'}],allowPartial:true};
  const result=solvePlacement(input,opt);invariant(input,result);
  assert.equal(result.optimal,true);assert.equal(result.report.placed,2);assert.equal(result.report.unplaced.length,1);
  assert.equal(result.report.required.satisfied,1);assert.equal(result.report.required.unassessed,1);assert.equal(result.report.required.violated,0);
  assert.equal(result.feasibility,'provenImpossible');
  assert.ok(result.proofs.some(p=>p.code==='multiplePartners'));
  assert.ok(result.report.issues.some(i=>i.status==='unassessed'));
});
test('priorité lexicographique : aucun gain de préférence ne rachète un impératif perdu',()=>{
  const layout=rowLayout(),input={layout,students:[pupil(1,{placement:'first_required'}),pupil(2,{placement:'front_preferred'}),pupil(3,{solo:'preferred'})],relations:[relation(1,2,'avoid_pair','preferred')],settings:{mixedPairs:true,talkative:true}};
  const good=evaluatePlacement(input,[entry(1,'2:0'),entry(2,'2:1'),entry(3,'3:0')]);
  const bad=evaluatePlacement(input,[entry(1,'4:0'),entry(2,'2:0'),entry(3,'3:0')]);
  assert.equal(good.report.required.violated,0); // placed first
  // rowLayout has only two physical ranks, so force far seat outside first by manual zone
  assert.equal(bad.report.required.violated,1);
  assert.ok(good.report.preferred.violated>bad.report.preferred.violated);
  assert.ok(compareScores(good.score,bad.score)<0);
});
test('7 impératifs premier rang pour 6 places : meilleur compromis et preuve',()=>{
  const layout=makeTemplate('doubleRows',3,3),students=Array.from({length:7},(_,i)=>pupil(i+1,{placement:'first_required'}));
  const input={layout,students,relations:[],settings:{occupation:'front'}};
  const result=solvePlacement(input,{...opt,exactLimit:0,maxEvaluations:10000});invariant(input,result);
  assert.equal(result.feasibility,'provenImpossible');assert.equal(result.report.required.violated,1);
  assert.ok(result.proofs.some(p=>p.code==='firstCapacity'));
  const missed=result.report.issues.find(i=>i.code==='first');
  assert.equal(spatialSeats(layout).find(s=>s.key===at(result,missed.studentIds[0])).rank,2);
});
test('avant saturé : priorité au troisième rang et non au dernier',()=>{
  const layout=makeTemplate('doubleRows',5,3),students=Array.from({length:13},(_,i)=>pupil(i+1,{placement:'front_required'}));
  const input={layout,students,relations:[],settings:{occupation:'spread'}};
  const result=solvePlacement(input,{...opt,exactLimit:0,maxEvaluations:12000});invariant(input,result);
  assert.equal(result.report.required.violated,1);assert.ok(result.proofs.some(p=>p.code==='frontCapacity'));
  const missed=result.report.issues.find(i=>i.code==='front');
  assert.equal(spatialSeats(layout).find(s=>s.key===at(result,missed.studentIds[0])).rank,3);
});
test('contradiction entre rapprochement et séparation : signalement sans hiérarchie arbitraire',()=>{
  const layout=rowLayout(),input={layout,students:[pupil(1),pupil(2)],relations:[relation(1,2,'pair'),relation(1,2,'avoid_near')]};
  const result=solvePlacement(input,opt);invariant(input,result);
  assert.equal(result.report.required.violated,1);assert.equal(result.feasibility,'provenImpossible');
  assert.ok(result.proofs.some(p=>p.code==='contradiction'));assert.equal(result.optimal,true);
});
test('une impossibilité prouvée ne se confond pas avec une limite de recherche',()=>{
  // A full room forces pupil 1 to have one partner, yet every partner is forbidden.
  // This circuit is not detected by the elementary bounds alone.
  const layout=makeTemplate('doubleRows',2,1);
  const input={layout,students:[pupil(1),pupil(2),pupil(3),pupil(4)],relations:[relation(1,2,'avoid_pair'),relation(1,3,'avoid_pair'),relation(1,4,'avoid_pair')]};
  const limited=solvePlacement(input,{seed:1,timeMs:0,exactLimit:0});invariant(input,limited);
  assert.equal(limited.feasibility,'notFound');assert.equal(limited.optimal,false);assert.equal(limited.state,'timeLimit');assert.equal(limited.proofs.length,0);
  const full=solvePlacement(input,opt);invariant(input,full);
  assert.equal(full.feasibility,'provenImpossible');assert.equal(full.optimal,true);assert.equal(full.proofs[0].code,'exhaustive');
});
test('bavards et mixité : écarter les bavards, ne pas déduire le sexe non renseigné',()=>{
  const layout=rowLayout(),students=[pupil(1,{talk:'very_high',sex:'boy'}),pupil(2,{talk:'very_high',sex:'girl'}),pupil(3,{sex:'girl'}),pupil(4,{sex:'boy'})];
  const input={layout,students,relations:[],settings:{mixedPairs:true,occupation:'front'}};
  const result=solvePlacement(input,opt);invariant(input,result);
  assert.equal(result.report.talkativePairs,0);assert.equal(result.report.mixedPairs,2);
  assert.notEqual(partnerKeys(layout).get(at(result,1)),at(result,2));
  const unknown=evaluatePlacement({...input,students:students.map(s=>({...s,sex:'unknown'}))},result.entries);
  assert.equal(unknown.report.mixedPairs,0);assert.equal(unknown.report.sameSexPairs,0);
  assert.equal(unknown.score[11],0);
});
test('binôme équivalent de deux tables simples et critère seul',()=>{
  const layout={width:24,height:24,nextItemId:4,items:[newItem(1,'board',8,1),newItem(2,'single',2,5),newItem(3,'single',4,5)]};
  const input={layout,students:[pupil(1,{solo:'required'}),pupil(2)],relations:[relation(1,2,'pair')]};
  const result=solvePlacement(input,opt);invariant(input,result);
  assert.equal(result.report.required.violated,1);assert.equal(result.feasibility,'provenImpossible');
  assert.equal(result.report.issues[0].code,'solo');
});
test('occupation avant ou équilibrée : choix du professeur respecté',()=>{
  const layout=makeTemplate('doubleRows',3,2),students=[pupil(1),pupil(2),pupil(3),pupil(4)];
  const front=solvePlacement({layout,students,relations:[],settings:{occupation:'front'}},opt);
  const spread=solvePlacement({layout,students,relations:[],settings:{occupation:'spread'}},opt);
  const zone=effectiveZones(layout);
  assert.ok(front.entries.every(e=>zone.get(e.seatKey)==='first'));
  assert.ok(spread.entries.some(e=>zone.get(e.seatKey)==='rest'));
});
test('nouvelle proposition : diversité entre solutions de qualité identique',()=>{
  const layout=makeTemplate('doubleRows',1,1),input={layout,students:[pupil(1),pupil(2)],relations:[]};
  const a=solvePlacement(input,opt);
  const b=solvePlacement({...input,previousProposal:a.entries},opt);
  invariant({...input,previousProposal:a.entries},b);assert.notDeepEqual(a.entries,b.entries);assert.deepEqual(a.score.slice(0,9),b.score.slice(0,9));
});
test('évaluation exhaustive vérifiée indépendamment par toutes les affectations d’un petit cas',()=>{
  const layout=makeTemplate('doubleRows',2,1),input={layout,students:[pupil(1,{placement:'first_required'}),pupil(2,{solo:'preferred'}),pupil(3,{talk:'high'})],relations:[relation(1,2,'avoid_pair')],locks:[{studentId:3,seatKey:'4:1'}]};
  const free=available(layout).filter(s=>s.key!==input.locks[0].seatKey);
  let min;
  for(const a of free)for(const b of free)if(a.key!==b.key){
    const e=evaluatePlacement(input,[entry(1,a.key),entry(2,b.key),entry(3,'4:1')]);
    if(!min||compareScores(e.score,min)<0)min=e.score;
  }
  const result=solvePlacement(input,opt);invariant(input,result);assert.equal(result.optimal,true);assert.equal(compareScores(result.score,min),0);
});
test('classe réaliste de 30 élèves : contraintes réalisables, stabilité et répétabilité',()=>{
  const layout=makeTemplate('doubleRows',6,3),s=available(layout),z=effectiveZones(layout);
  const students=Array.from({length:30},(_,i)=>pupil(i+1,{sex:i%2?'girl':'boy',talk:i%7===0?'very_high':i%4===0?'high':'ordinary',...(i<5?{placement:'first_required'}:i<10?{placement:'front_required'}:i===29?{solo:'required'}:{})}));
  const relations=[relation(1,2,'pair'),relation(3,4,'pair'),relation(5,6,'pair'),relation(1,14,'avoid_near'),relation(3,25,'avoid_near'),relation(7,8,'avoid_pair'),relation(21,25,'avoid_near'),relation(11,12,'pair','preferred')];
  const input={layout,students,relations,locks:[{studentId:1,seatKey:s.find(x=>z.get(x.key)==='first').key}],settings:{mixedPairs:true,generalMix:true}};
  const options={seed:177,timeMs:15000,maxEvaluations:12000,exactLimit:0};
  const a=solvePlacement(input,options);invariant(input,a);
  assert.equal(a.report.required.violated,0);assert.equal(a.feasibility,'satisfied');
  const b=solvePlacement(input,options);assert.deepEqual(a.entries,b.entries);assert.deepEqual(a.score,b.score);
});
test('annulation : renvoyer le meilleur plan matériellement valide déjà trouvé',()=>{
  const input={layout:makeTemplate('doubleRows',5,3),students:Array.from({length:26},(_,i)=>pupil(i+1)),relations:[]};
  let cancelled=false;
  const generator=searchPlacement(input,{...opt,shouldCancel:()=>cancelled,exactLimit:0});
  const first=generator.next();assert.equal(first.done,false);invariant(input,first.value);
  cancelled=true;const stopped=generator.next();assert.equal(stopped.done,true);assert.equal(stopped.value.state,'cancelled');invariant(input,stopped.value);
  assert.deepEqual(first.value.entries,stopped.value.entries);
});
test('aucune place, absence de tableau et zone manuelle : diagnostic sans faux impératif satisfait',()=>{
  const layout=makeTemplate('empty'),input={layout,students:[pupil(1,{placement:'first_required'})],relations:[],allowPartial:true};
  const r=solvePlacement(input,opt);invariant(input,r);
  assert.equal(r.report.placed,0);assert.equal(r.report.required.unassessed,1);assert.equal(r.feasibility,'provenImpossible');
  layout.items.push(newItem(1,'single',2,3));layout.nextItemId=2;layout.items[0].seats[0].zone='first';
  const s=solvePlacement(input,opt);invariant(input,s);assert.equal(s.feasibility,'satisfied');
});
test('preuves de capacité des places seules et des binômes',()=>{
  const layout=makeTemplate('doubleRows',1,1);
  const solo={layout,students:[pupil(1,{solo:'required'}),pupil(2,{solo:'required'})],relations:[]};
  const r=solvePlacement(solo,{seed:12,timeMs:0,exactLimit:0});
  assert.equal(r.feasibility,'provenImpossible');assert.ok(r.proofs.some(p=>p.code==='soloCapacity'));
  const pair={layout,students:[pupil(1),pupil(2),pupil(3),pupil(4)],relations:[relation(1,2,'pair'),relation(3,4,'pair')],allowPartial:true};
  const b=solvePlacement(pair,opt);invariant(pair,b);assert.ok(b.proofs.some(p=>p.code==='pairCapacity'));
});
test('les paramètres de durée ne peuvent pas rendre le calcul non borné',()=>{
  const input={layout:makeTemplate('doubleRows',1,1),students:[pupil(1)],relations:[]};
  assert.throws(()=>solvePlacement(input,{timeMs:NaN}),e=>e.code==='settings');
  assert.throws(()=>solvePlacement(input,{batchSize:NaN}),e=>e.code==='settings');
});
