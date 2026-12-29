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

test('voisinage des rangées : même table, allée, diagonale, place intermédiaire et colonne opposée',async()=>{
  const {spatialSeats,neighborhood,neighborhoodOf}=await import('../src/rooms.ts');
  const l=makeTemplate('doubleRows',3,3),tables=l.items.filter(i=>i.kind==='double');
  const seats=spatialSeats(l),p=(table,seat)=>seats.find(s=>s.key===tables[table].id+':'+seat);
  assert.equal(neighborhood(p(0,1),p(0,0)),'sameTable');
  assert.equal(neighborhood(p(0,1),p(1,0)),'immediate'); // across aisle
  assert.equal(neighborhood(p(0,1),p(4,0)),'immediate'); // across aisle and one rank
  assert.equal(neighborhood(p(0,0),p(1,0)),'distant'); // one place in between
  assert.equal(neighborhood(p(0,0),p(4,0)),'far'); // one place and rank
  for(const table of [2,5,8])for(const index of [0,1])assert.equal(neighborhood(p(0,1),p(table,index)),'far');
  for(const a of seats)for(const b of seats)assert.equal(neighborhood(a,b),neighborhood(b,a));
  assert.equal(neighborhoodOf(l,p(0,0).key).size,seats.length-1);
});
test('rangées irrégulières et tableau sur le côté : deux bandes réelles et rangs stables',async()=>{
  const {spatialSeats,newItem}=await import('../src/rooms.ts');
  const l={width:40,height:30,nextItemId:6,items:[newItem(1,'board',38,10,1),newItem(2,'single',34,5),newItem(3,'single',33,12),newItem(4,'single',25,5),newItem(5,'single',14,5)]};
  let seats=spatialSeats(l);assert.deepEqual(seats.map(s=>s.rank),[1,1,2,3]);
  l.items[1].seats[0].blocked=true;seats=spatialSeats(l);assert.deepEqual(seats.map(s=>s.rank),[1,1,2,3]);
  const z=effectiveZones(l);assert.equal(z.get('3:0'),'first');assert.equal(z.get('4:0'),'front');assert.equal(z.get('5:0'),'rest');
  l.items[4].seats[0].zone='front';assert.equal(effectiveZones(l).get('5:0'),'front');
  l.items.shift();assert.ok(spatialSeats(l).every(s=>s.rank===null));
});
test('binômes de tables simples : seulement deux voisines jointives sans ambiguïté',async()=>{
  const {newItem,partnerKeys,spatialSeats,neighborhood}=await import('../src/rooms.ts');
  const l={width:24,height:24,nextItemId:6,items:[newItem(1,'single',2,5),newItem(2,'single',4,5),newItem(3,'single',8,5),newItem(4,'double',10,10)]};
  const pairs=partnerKeys(l);assert.equal(pairs.get('1:0'),'2:0');assert.equal(pairs.get('2:0'),'1:0');assert.equal(pairs.get('3:0'),undefined);assert.equal(pairs.get('4:0'),'4:1');
  const seats=spatialSeats(l);assert.equal(neighborhood(seats[0],seats[1]),'immediate'); // separate furniture, equivalent partner
  l.items.push(newItem(5,'single',6,5));assert.equal(partnerKeys(l).get('1:0'),undefined);
  l.items=l.items.filter(i=>i.id!==5);l.items[1].rotation=2;assert.equal(partnerKeys(l).get('1:0'),undefined);
});
test('U et îlots : proximité locale, côtés opposés éloignés, rotation globale invariante',async()=>{
  const {spatialSeats,neighborhood,partnerKeys}=await import('../src/rooms.ts');
  for(const template of ['u','islands']){
    const l=makeTemplate(template),seats=spatialSeats(l),byKey=new Map(seats.map(s=>[s.key,s]));
    for(const a of seats)for(const b of seats){
      assert.equal(neighborhood(a,b),neighborhood({...a,x:l.height-a.y,y:a.x},{...b,x:l.height-b.y,y:b.x}));
    }
    const pairs=partnerKeys(l);assert.equal(pairs.size,seats.length);
    for(const [a,b] of pairs)assert.equal(neighborhood(byKey.get(a),byKey.get(b)),'sameTable');
    assert.ok(seats.some(a=>seats.some(b=>a.itemId!==b.itemId&&neighborhood(a,b)==='immediate')));
    assert.ok(seats.some(a=>seats.some(b=>neighborhood(a,b)==='far')));
    assert.ok(seats.every(s=>s.rank!==null));
  }
});
