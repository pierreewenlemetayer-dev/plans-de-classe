import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeTemplate,capacity,totalSeats,within,overlapIds,effectiveZones,seatPoint,moveSelection,rotateSelection,addFurniture,duplicateSelection,resizeLayout,warnings} from '../src/rooms.ts';

test('modèles : mobilier dans les limites, sans chevauchement ni identifiants en double',()=>{
  for(const [template,expected] of [['doubleRows',30],['singleRows',15],['u',24],['islands',24],['empty',0]]){
    const l=makeTemplate(template);
    assert.equal(capacity(l),expected);assert.equal(totalSeats(l),expected);
    assert.ok(l.items.every(i=>within(l,i)));assert.equal(overlapIds(l).size,0);
    assert.equal(new Set(l.items.map(i=>i.id)).size,l.items.length);
    assert.ok(l.items.every(i=>i.id<l.nextItemId));
  }
  for(const template of ['doubleRows','singleRows'])for(let rows=1;rows<=8;rows++)for(let columns=1;columns<=8;columns++){
    const l=makeTemplate(template,rows,columns);
    assert.ok(l.items.every(i=>within(l,i)));
    assert.equal(overlapIds(l).size,0);
    assert.equal(capacity(l),rows*columns*(template==='doubleRows'?2:1));
  }
});
test('zones : les deux premiers rangs et les corrections manuelles',()=>{
  const l=makeTemplate('doubleRows',4,3);
  const a=l.items.filter(i=>i.kind==='double');
  let z=effectiveZones(l);
  assert.equal(z.get(a[0].id+':0'),'first');assert.equal(z.get(a[3].id+':0'),'front');assert.equal(z.get(a[6].id+':0'),'rest');
  a[0].seats[0].blocked=true;a[6].seats[0].zone='first';z=effectiveZones(l);
  assert.equal(z.get(a[0].id+':0'),'first');assert.equal(z.get(a[6].id+':0'),'first');
  assert.equal(capacity(l),23);
  l.items=l.items.filter(i=>i.kind!=='board');z=effectiveZones(l);
  assert.equal(z.get(a[1].id+':0'),'rest');assert.equal(z.get(a[6].id+':0'),'first');
  assert.ok(warnings(l).some(w=>w.includes('Aucun tableau')));
});
test('rotations : la même place conserve son index',()=>{
  const l=makeTemplate('doubleRows',1,1);const table=l.items.find(i=>i.kind==='double');
  const expected=[[1,1],[1,1],[3,1],[1,3]];
  let next=l;
  for(let rotation=0;rotation<4;rotation++){
    const i=next.items.find(i=>i.id===table.id);
    assert.deepEqual(seatPoint(i,0).map((v,n)=>v-[i.x,i.y][n]),expected[rotation]);
    assert.equal(i.seats.length,2);
    next=rotateSelection(next,[i.id]);
  }
  assert.equal(next.items.find(i=>i.id===table.id).rotation,0);
});
test('déplacement groupé borné et duplication sans chevauchement avec nouveaux identifiants',()=>{
  const l=makeTemplate('doubleRows',2,2);
  const tables=l.items.filter(i=>i.kind==='double');const ids=tables.slice(0,2).map(i=>i.id);
  const next=moveSelection(l,ids,-999,-999);
  const moved=next.items.filter(i=>ids.includes(i.id));
  assert.ok(next.items.every(i=>within(next,i)));
  assert.equal(moved[1].x-moved[0].x,tables[1].x-tables[0].x);
  assert.equal(moved[0].y,0);
  const d=duplicateSelection(l,ids);assert.ok(d);assert.equal(d.ids.length,2);assert.ok(d.ids.every(id=>id>=l.nextItemId));assert.equal(overlapIds(d.layout).size,0);
  const copy=d.layout.items.filter(i=>d.ids.includes(i.id));assert.equal(copy[1].x-copy[0].x,tables[1].x-tables[0].x);
  assert.equal(capacity(d.layout),capacity(l)+4);
  const added=addFurniture(d.layout,'obstacle');assert.ok(added);assert.equal(overlapIds(added.layout).size,0);
  const without={...added.layout,items:added.layout.items.filter(i=>!added.ids.includes(i.id))};
  const again=addFurniture(without,'single');assert.ok(again.ids[0]>added.ids[0]);
});
test('chevauchement et redimensionnement : alerte, pas de troncature du mobilier',()=>{
  const l=makeTemplate('doubleRows',2,2);const tables=l.items.filter(i=>i.kind==='double');
  const next=moveSelection(l,[tables[1].id],tables[0].x-tables[1].x,0);
  assert.ok(overlapIds(next).has(tables[0].id));assert.ok(warnings(next).some(w=>w.includes('chevauchent')));
  assert.equal(resizeLayout(l,12,12),null);assert.ok(resizeLayout(l,40,40));assert.equal(resizeLayout(l,0,40),null);
});
