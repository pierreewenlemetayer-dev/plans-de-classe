import {test} from 'node:test';
import assert from 'node:assert/strict';
import {movePupil,pupilNames,locksOf} from '../src/plans.ts';
import {makeTemplate} from '../src/rooms.ts';
const layout=makeTemplate('doubleRows',2,2);
const entries=[{studentId:1,seatKey:'3:0',locked:false},{studentId:2,seatKey:'3:1',locked:false},{studentId:3,seatKey:null,locked:false}];
test('déplacement, échange, banc, aucune mutation des anciennes entrées',()=>{
 const swapped=movePupil(layout,entries,1,'3:1');
 assert.deepEqual(swapped.map(e=>e.seatKey),['3:1','3:0',null]);
 const bench=movePupil(layout,swapped,2,null);
 assert.deepEqual(bench.map(e=>e.seatKey),['3:1',null,null]);
 const fromBench=movePupil(layout,bench,3,'3:1');
 assert.deepEqual(fromBench.map(e=>e.seatKey),[null,null,'3:1']);
 assert.deepEqual(entries.map(e=>e.seatKey),['3:0','3:1',null]);
});
test('les verrous et les places indisponibles ne sont jamais contournés',()=>{
 const locked=entries.map(e=>e.studentId===2?{...e,locked:true}:e);
 assert.throws(()=>movePupil(layout,locked,1,'3:1'),/verrouillée/);
 assert.throws(()=>movePupil(layout,locked,2,null),/Déverrouille/);
 assert.throws(()=>movePupil(layout,entries,1,'999:0'),/indisponible/);
 assert.deepEqual(locksOf(locked),[{studentId:2,seatKey:'3:1'}]);
});
test('prénoms homonymes, initiales identiques et noms complets',()=>{
 const students=[{id:1,firstName:'Alex',lastName:'Martin'},{id:2,firstName:'Alex',lastName:'Morel'},{id:3,firstName:'Alex',lastName:'Martin'},{id:4,firstName:'Camille',lastName:'Exemple'}];
 const names=pupilNames(students,'first');assert.equal(new Set(names.values()).size,4);assert.equal(names.get(4),'Camille');
 assert.equal(new Set(pupilNames(students,'full').values()).size,4);
});
