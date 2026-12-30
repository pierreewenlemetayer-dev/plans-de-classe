import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compileHistory,compareHistory,orderedHistory,pupilHistory,relevantHistory,positions,previousHistory} from '../src/history.ts';
import {solvePlacement,evaluatePlacement,compareScores} from '../src/placement.ts';
import {makeTemplate,newItem,spatialSeats,partnerKeys,size} from '../src/rooms.ts';

const pupil=(id,changes={})=>({id,active:true,sex:'unknown',placement:'free',talk:'ordinary',solo:'free',...changes});
const layout={width:30,height:30,nextItemId:4,items:[newItem(1,'board',10,1),newItem(2,'double',2,5),newItem(3,'double',20,18)]};
const peers=[pupil(1),pupil(2),pupil(3),pupil(4)];
const keys=['2:0','2:1','3:0','3:1'];
const assignment=(ids=[1,2,3,4],seats=keys)=>ids.map((studentId,i)=>({studentId,seatKey:seats[i]??null}));
const plan=(id,entries=assignment(),roomId=1,room=layout,groupId=null)=>({id,classId:1,groupId,roomId,name:'P'+id,validatedAt:new Date(Date.UTC(2026,8,id)).toISOString(),layout:room,entries});
const opts={seed:709,timeMs:10000,maxEvaluations:50000};
const input=(plans,referenceId,students=peers,room=layout,roomId=1)=>({layout:room,students,relations:[],history:{roomId,plans,...(referenceId?{referenceId}:{})}});
const indices=(h,i,k,n=4)=>h.pair[i*n+k];

test('renouvellement : tous les élèves peuvent changer simultanément de place et de binôme',()=>{
 const old=plan(1),problem=input([old]);
 const found=solvePlacement(problem,opts);assert.equal(found.optimal,true);assert.equal(found.report.required.violated,0);
 const c=compareHistory(old,1,layout,found.entries);
 assert.equal(c.common,4);assert.equal(c.places,0);assert.equal(c.pairs,0);assert.equal(c.knownPairs,2);
 assert.ok(compareScores(found.score,evaluatePlacement(problem,old.entries).score)<0);
});
test('récence, fréquence, même salle et déduplication des plans',()=>{
 const older=plan(1,assignment([1,3,2,4])),recent=plan(2);
 const compile=plans=>compileHistory({roomId:1,plans},true,peers,layout,spatialSeats(layout));
 const h=compile([older,recent,recent]);
 assert.ok(indices(h,0,1)>indices(h,0,2)); // recent pair weighs more
 const cross=compile([plan(2,assignment(),2)]);
 const same=compile([recent]);assert.ok(indices(same,0,1)>indices(cross,0,1));
 assert.equal(same.unary[0]>cross.unary[0],true);
 assert.deepEqual([...compile([older,recent]).pair],[...h.pair]);
 assert.ok(indices(compile([plan(3),recent,older]),0,1)>indices(h,0,1));
 assert.deepEqual(orderedHistory([recent,older,recent]).map(p=>p.id),[2,1]);
 assert.equal(previousHistory([plan(3,assignment(),2),recent],1,[1,2,3,4]).id,2);
});
test('aucune identité exacte de place entre salles et priorité au même espace historique',()=>{
 const old=plan(1,assignment(),2);
 const c=compareHistory(old,1,layout,assignment());
 assert.equal(c.places,null);assert.equal(c.pairs,2);assert.equal(c.knownZones,4);
 // Identical numeric furniture ids in a different room cannot produce seat-repeat costs.
 const cross=compileHistory({roomId:1,plans:[old]},true,peers,layout,spatialSeats(layout));
 const same=compileHistory({roomId:1,plans:[plan(1)]},true,peers,layout,spatialSeats(layout));
 // Same zone on adjacent seat: no penalty for exact identity from the other room.
 assert.equal(cross.unary[0],cross.unary[1]);assert.ok(same.unary[0]>same.unary[1]);
});
test('référence inter-salles : binômes prioritaires, profondeur et position relative',()=>{
 const other={...layout,nextItemId:14,items:layout.items.map(i=>({...i,id:i.id+10}))};
 const old=plan(1);const problem=input([old],1,peers,other,2);
 const found=solvePlacement(problem,opts);const c=compareHistory(old,2,other,found.entries);
 assert.equal(c.places,null);assert.equal(c.pairs,2);assert.equal(c.zones,4);
 assert.equal(found.score[6],0);assert.equal(found.score[8],0);assert.equal(found.score[9],0);
 assert.equal(found.score[14],0); // renewal disabled in reference mode
 assert.deepEqual(evaluatePlacement({...problem,settings:{renewal:false}},found.entries).score,found.score);
});
test('un impératif actuel surpasse le binôme historique et la ressemblance',()=>{
 const old=plan(1);const problem={...input([old],1),relations:[{studentA:1,studentB:2,kind:'avoid_pair',strength:'required'}]};
 const found=solvePlacement(problem,opts);
 assert.equal(found.report.required.violated,0);
 const a=found.entries.find(e=>e.studentId===1),b=found.entries.find(e=>e.studentId===2);
 assert.notEqual(partnerKeys(layout).get(a.seatKey),b.seatKey);
 assert.ok(compareScores(found.score,evaluatePlacement(problem,old.entries).score)<0);
 const desired={...input([old]),students:peers.map(p=>p.id===3?{...p,placement:'first_required'}:p)};
 assert.equal(solvePlacement(desired,opts).report.required.violated,0);
});
test('historique individuel : banc, groupe partiel, homonymes par ID, nouveaux élèves',()=>{
 const old=plan(1,assignment([1,2,3],[keys[0],keys[1],null]),1,layout,1);
 const later=plan(2,assignment([1,4],[keys[2],keys[3]]),2,layout,2);
 const a=pupilHistory([old,later,old],1);assert.equal(a.rows.length,2);assert.equal(a.placed,2);assert.equal(a.distinctSeats,2);assert.equal(a.distinctPartners,2);
 const b=pupilHistory([old,later],3);assert.equal(b.rows.length,1);assert.equal(b.placed,0);assert.equal(b.distinctPartners,0);
 const relevant=relevantHistory([old,later,plan(3,assignment([99],[keys[0]]))],[1,3,5]);assert.deepEqual(relevant.map(p=>p.id),[2,1]);
 const students=[...peers,pupil(5)],h=compileHistory({roomId:1,plans:[old,later]},true,students,layout,spatialSeats(layout));
 assert.ok([...h.unary.slice(4*4,5*4)].every(v=>v===0));assert.equal(h.solo[4],0);assert.equal(h.exposure[4],0);
 assert.ok([...h.pair.slice(4*5,5*5)].every(v=>v===0));
 const comparison=compareHistory(old,1,layout,assignment([1,2,3],[keys[0],null,keys[2]]));
 assert.equal(comparison.common,1);assert.equal(comparison.knownPairs,0);assert.equal(comparison.knownZones,1);
});
test('équité : les observations de profondeur, solitude et exposition sont centrées sur les élèves observés',()=>{
 // Three tables, first/middle/back, unambiguous relative depths.
 const r=makeTemplate('doubleRows',3,1),s=spatialSeats(r);
 const students=[pupil(1),pupil(2),pupil(3,{talk:'very_high'}),pupil(4)];
 const old=plan(1,assignment([1,2,3],[s[4].key,s[0].key,s[1].key]),1,r);
 const h=compileHistory({roomId:1,plans:[old]},true,students,r,s);
 assert.ok(h.solo[0]>h.solo[1]);assert.ok(h.exposure[1]>h.exposure[0]);
 assert.equal(h.solo[3],0);assert.equal(h.exposure[3],0);
 // Pupil 1 has been seated at the back; never treat newcomer 4 as if they were.
 assert.ok(h.unary[0*s.length+5]>h.unary[0*s.length+0]);assert.ok([...h.unary.slice(3*s.length)].every(v=>v===0));
});
test('géométrie de référence : rotation 180° préserve la profondeur et le côté relatif au tableau',()=>{
 const rotated={...layout,items:layout.items.map(i=>{const [w,h]=size(i.kind,i.rotation);return {...i,x:layout.width-i.x-w,y:layout.height-i.y-h,rotation:(i.rotation+2)%4};})};
 const a=positions(layout),b=positions(rotated);
 for(const key of keys){assert.equal(a.get(key).depth,b.get(key).depth);assert.equal(a.get(key).lateral,b.get(key).lateral);assert.equal(a.get(key).side,b.get(key).side);}
});
test('option désactivée : aucune influence historique, même avec des plans existants',()=>{
 const old=plan(1),problem={...input([old]),settings:{renewal:false}};
 assert.deepEqual(evaluatePlacement(problem,old.entries).score,evaluatePlacement({...problem,history:undefined},old.entries).score);
});
test('classe de 30 élèves, plusieurs plans et critères impératifs : recherche cohérente',()=>{
 const room=makeTemplate('doubleRows',5,3),seats=spatialSeats(room),students=Array.from({length:30},(_,i)=>pupil(i+1,i<3?{placement:'first_required'}:{}));
 const history=Array.from({length:12},(_,i)=>plan(i+1,assignment(students.map(s=>s.id),seats.map((_,k)=>seats[(k+i*3)%seats.length].key)),i%3===0?2:1,room,i%2?1:null));
 const problem={...input(history,undefined,students,room),relations:[{studentA:1,studentB:30,kind:'avoid_near',strength:'required'},{studentA:7,studentB:8,kind:'pair',strength:'required'}]};
 const found=solvePlacement(problem,{...opts,exactLimit:0,maxEvaluations:30000});
 assert.equal(found.report.placed,30);assert.equal(found.report.required.violated,0);
 assert.equal(compareScores(found.score,evaluatePlacement(problem,found.entries).score),0);
});

test('historique volumineux : 250 plans validés comptent sans plafonnement arbitraire',()=>{
 const room=makeTemplate('doubleRows',5,3),seats=spatialSeats(room),students=Array.from({length:30},(_,i)=>pupil(i+1));
 const all=Array.from({length:250},(_,i)=>plan(i+1,assignment(students.map(s=>s.id),seats.map((_,k)=>seats[(k+i*2)%seats.length].key)),i%2+1,room));
 const h=compileHistory({roomId:1,plans:all},true,students,room,seats);
 const recent=compileHistory({roomId:1,plans:all.slice(-10)},true,students,room,seats);
 assert.ok(h.pair.reduce((a,b)=>a+b,0)>recent.pair.reduce((a,b)=>a+b,0));
 assert.equal(pupilHistory(all,1).placed,250);
});
