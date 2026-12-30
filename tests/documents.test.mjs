import test from 'node:test';
import assert from 'node:assert/strict';
import {makeScene,pagesFor,projectionScene,defaultPreferences,svg,suggestedName} from '../src/documents.ts';
import {makeTemplate,newItem} from '../src/rooms.ts';
const student=(id,firstName,lastName)=>({id,classId:71,firstName,lastName,talk:'very_high',placement:'first_required',solo:'required',sex:'girl',active:true});
const source=()=>{
 const layout=makeTemplate('doubleRows',3,2);
 const table=layout.items.find(i=>i.kind==='double');
 return {className:'6e A',roomName:'Salle 204',groupName:'',plan:{id:99,name:'P1',classId:71,groupId:null,roomId:88,number:1,layout,students:[student(1,'Éléonore','Dupont'),student(2,'Éléonore','Durand'),student(3,'Secret banc','Privé'),student(4,'<Alice & Co>','Fictif')],entries:[{studentId:1,seatKey:table.id+':0',locked:true},{studentId:2,seatKey:table.id+':1',locked:false},{studentId:3,seatKey:null,locked:false},{studentId:4,seatKey:layout.items.filter(i=>i.kind==='double')[1].id+':0',locked:false}],settings:{occupation:'front'},validatedAt:'2026-12-30T12:00:00Z',createdAt:'2026-12-30T12:00:00Z',stale:false}};
};
const labels=s=>s.elements.filter(e=>e.kind==='text').map(e=>e.value).join(' ');
test('document public : noms homonymes distingués, banc et caractéristiques absents, échappement SVG',()=>{
 const s=source(),scene=makeScene(s,{...defaultPreferences,names:'first'});
 const text=labels(scene),raw=JSON.stringify(scene);
 assert.match(text,/Éléonore Dupont/);assert.match(text,/Éléonore Durand/);
 assert.doesNotMatch(raw,/Secret banc|first_required|very_high|locked|studentId|classId|occupation/);
 assert.match(svg(scene),/&lt;Alice/);assert.doesNotMatch(svg(scene),/<Alice/);
 const conf=makeScene(s,defaultPreferences,true);assert.match(labels(conf),/Document confidentiel/);assert.match(labels(conf),/1R!/);
 const projection=projectionScene(s,{...defaultPreferences,view:'pupil'});
 assert.doesNotMatch(JSON.stringify(projection),/confidentiel|1R!|B2|Secret banc|2026|locked/);
});
test('orientation élèves/professeur et tableau latéral',()=>{
 const s=source();s.plan.layout={width:20,height:30,nextItemId:3,items:[newItem(1,'board',18,10,1),newItem(2,'double',5,5)]};s.plan.entries[0].seatKey='2:0';s.plan.entries[1].seatKey='2:1';
 const a=makeScene(s,{...defaultPreferences,view:'pupil'}),b=makeScene(s,{...defaultPreferences,view:'teacher'});
 const board=v=>v.elements.find(e=>e.kind==='text'&&e.value==='Tableau');
 assert.equal(a.width,b.width);assert.equal(a.height,b.height);assert.ok(board(a).y<board(b).y);
 assert.ok(board(a).y<6);assert.ok(board(b).y>b.height-5);
});
test('formats et groupement : géométrie entièrement dans la page, une seule feuille A4 pour quatre plans, page suivante',()=>{
 const scene=makeScene(source(),defaultPreferences);
 for(const paper of ['A5','A4','A3'])for(const orientation of ['portrait','landscape','auto'])for(const perPage of [1,2,4]){
   const pages=pagesFor(Array(5).fill(scene),{...defaultPreferences,paper,orientation,perPage});
   assert.equal(pages.length,Math.ceil(5/perPage));if(perPage!==1)assert.ok(Math.abs(pages[0].width*pages[0].height-595.28*841.89)<1);
   for(const p of pages)for(const e of p.elements){
     const x=e.kind==='rect'?e.x:e.x-e.w/2,y=e.kind==='rect'?e.y:e.y-e.h/2;
     assert.ok(x>=0&&y>=0&&x+e.w<=p.width+.001&&y+e.h<=p.height+.001);
   }
 }
 assert.equal(suggestedName([source()],'pdf'),'6e_A_Salle_204_P1.pdf');
});
