export type Kind='single'|'double'|'board'|'desk'|'obstacle';
export type Zone='auto'|'first'|'front'|'rest';
export type Seat={blocked:boolean;zone:Zone};
export type Item={id:number;kind:Kind;x:number;y:number;rotation:number;seats:Seat[]};
export type Layout={width:number;height:number;nextItemId:number;items:Item[]};
export type Room={id:number;name:string;layout:Layout;canUndo:boolean;canRedo:boolean};
export type Template='doubleRows'|'singleRows'|'u'|'islands'|'empty';
export type EffectiveZone=Exclude<Zone,'auto'>;
export const kinds:Record<Kind,string>={single:'Table simple',double:'Table double',board:'Tableau',desk:'Bureau du professeur',obstacle:'Obstacle'};
export const zones:Record<Zone,string>={auto:'Automatique',first:'Premier rang',front:'Avant (hors premier rang)',rest:'Reste de la salle'};
export const templates:Record<Template,string>={doubleRows:'Rangées de tables doubles',singleRows:'Rangées de tables simples',u:'Disposition en U',islands:'Îlots',empty:'Salle vide'};
export function size(kind:Kind,rotation=0):[number,number]{
  const [w,h]=kind==='single'||kind==='obstacle'?[2,2]:kind==='board'?[8,1]:[4,2];
  return rotation%2?[h,w]:[w,h];
}
export function copyLayout(l:Layout):Layout{return {width:l.width,height:l.height,nextItemId:l.nextItemId,items:l.items.map(i=>({...i,seats:i.seats.map(s=>({...s}))}))};}
export function newItem(id:number,kind:Kind,x:number,y:number,rotation=0):Item{
  return {id,kind,x,y,rotation,seats:Array.from({length:kind==='single'?1:kind==='double'?2:0},()=>({blocked:false,zone:'auto'}))};
}
export function makeTemplate(template:Template,rows=5,columns=3):Layout{
  rows=Math.max(1,Math.min(8,Math.trunc(rows)||1));columns=Math.max(1,Math.min(8,Math.trunc(columns)||1));
  const l:Layout={width:34,height:30,nextItemId:1,items:[]};
  const add=(kind:Kind,x:number,y:number,r=0)=>l.items.push(newItem(l.nextItemId++,kind,x,y,r));
  if(template==='empty')return l;
  if(template==='doubleRows'||template==='singleRows'){
    const kind=template==='doubleRows'?'double':'single';
    const [w]=size(kind);
    l.width=Math.max(24,columns*(w+2)+4);l.height=Math.max(24,rows*5+7);
    add('board',Math.floor((l.width-8)/2),1);
    add('desk',l.width-6,3);
    const start=Math.floor((l.width-(columns*(w+2)-2))/2);
    for(let r=0;r<rows;r++)for(let c=0;c<columns;c++)add(kind,start+c*(w+2),7+r*5);
  }else if(template==='u'){
    l.width=34;l.height=34;
    add('board',13,1);add('desk',25,3);
    for(let r=0;r<4;r++){add('double',3,6+r*5,1);add('double',29,6+r*5,3);}
    for(let c=0;c<4;c++)add('double',6+c*6,27,2);
  }else{
    l.width=36;l.height=30;
    add('board',14,1);add('desk',29,3);
    for(let r=0;r<2;r++)for(let c=0;c<3;c++){
      add('double',5+c*11,8+r*10,2);add('double',5+c*11,10+r*10,0);
    }
  }
  return l;
}
export function within(l:Layout,i:Item):boolean{
  const [w,h]=size(i.kind,i.rotation);
  return Number.isInteger(i.x)&&Number.isInteger(i.y)&&i.x>=0&&i.y>=0&&i.x+w<=l.width&&i.y+h<=l.height;
}
export function overlaps(a:Item,b:Item):boolean{
  const [aw,ah]=size(a.kind,a.rotation),[bw,bh]=size(b.kind,b.rotation);
  return a.x<b.x+bw&&b.x<a.x+aw&&a.y<b.y+bh&&b.y<a.y+ah;
}
export function overlapIds(l:Layout):Set<number>{
  const found=new Set<number>();
  for(let i=0;i<l.items.length;i++)for(let j=i+1;j<l.items.length;j++)if(overlaps(l.items[i],l.items[j])){found.add(l.items[i].id);found.add(l.items[j].id);}
  return found;
}
export function capacity(l:Layout){return l.items.reduce((n,i)=>n+i.seats.filter(s=>!s.blocked).length,0);}
export function totalSeats(l:Layout){return l.items.reduce((n,i)=>n+i.seats.length,0);}
// Seat index is invariant under every rotation. Points are real grid coordinates.
export function seatPoint(i:Item,index:number):[number,number]{
  const x=i.kind==='double'?1+2*index:1,y=1;
  const [w,h]=size(i.kind,0);
  const local=i.rotation===1?[h-y,x]:i.rotation===2?[w-x,h-y]:i.rotation===3?[y,w-x]:[x,y];
  return [i.x+local[0],i.y+local[1]];
}
// Board nearest edge defines the front axis; blocked seats remain physical
// seats and do not change the rank of the others. Group depths within one cell
// of the band start (not of the previous seat, which would chain staggered rows).
export type SpatialSeat={key:string;itemId:number;index:number;x:number;y:number;blocked:boolean;zone:Zone;rank:number|null;depth:number|null};
export type Neighborhood='sameTable'|'immediate'|'distant'|'far';
export const neighborhoodLabels:Record<Neighborhood,string>={sameTable:'Même table',immediate:'Proximité immédiate',distant:'Proximité plus distante',far:'Éloignement suffisant'};
export function spatialSeats(l:Layout):SpatialSeat[]{
  const board=l.items.filter(i=>i.kind==='board').sort((a,b)=>a.id-b.id)[0];
  const [bw,bh]=board?size('board',board.rotation):[0,0];
  const horizontal=board&&board.rotation%2===0;
  const center=board?(horizontal?board.y+bh/2:board.x+bw/2):0;
  const direction=center<(horizontal?l.height:l.width)/2?1:-1;
  const seats:SpatialSeat[]=l.items.flatMap(i=>i.seats.map((s,index)=>{
    const [x,y]=seatPoint(i,index);
    return {key:i.id+':'+index,itemId:i.id,index,x,y,blocked:s.blocked,zone:s.zone,rank:null,depth:board?((horizontal?y:x)-center)*direction:null};
  }));
  if(board){
    let rank=0,anchor=-Infinity;
    for(const seat of [...seats].sort((a,b)=>a.depth!-b.depth!||a.itemId-b.itemId||a.index-b.index)){
      if(seat.depth!-anchor>1){rank++;anchor=seat.depth!;}
      seat.rank=rank;
    }
  }
  return seats;
}
export function effectiveZones(l:Layout):Map<string,EffectiveZone>{
  return new Map(spatialSeats(l).map(s=>[s.key,s.zone!=='auto'?s.zone:s.rank===1?'first':s.rank===2?'front':'rest']));
}
// Calibrated against the default 2-cell seat pitch and 5-cell row pitch.
// Adjacent aisle/row diagonals (4,5) are immediate; (6,5), with an
// intervening place, is sufficiently far. Same table always takes precedence.
export function neighborhood(a:SpatialSeat,b:SpatialSeat):Neighborhood{
  if(a.itemId===b.itemId)return 'sameTable';
  const dx=Math.abs(a.x-b.x),dy=Math.abs(a.y-b.y);
  if(Math.max(dx,dy)<=5&&dx*dx+dy*dy<=42.25)return 'immediate';
  if(dx*dx+dy*dy<=56.25)return 'distant';
  return 'far';
}
// Unambiguous individual tables touching side by side, with identical facing,
// can form a binôme. Across an aisle or in a chain of three, never invent a pair.
export function partnerKeys(l:Layout):Map<string,string>{
  const pairs=new Map<string,string>();
  for(const i of l.items)if(i.kind==='double'){
    pairs.set(i.id+':0',i.id+':1');pairs.set(i.id+':1',i.id+':0');
  }
  const singles=l.items.filter(i=>i.kind==='single');
  const adjacency=new Map<number,number[]>();
  for(const i of singles){
    const peers=singles.filter(j=>j.id!==i.id&&j.rotation===i.rotation&&
      (i.rotation%2===0?i.y===j.y&&Math.abs(i.x-j.x)===2:i.x===j.x&&Math.abs(i.y-j.y)===2));
    adjacency.set(i.id,peers.map(j=>j.id));
  }
  for(const i of singles){
    const p=adjacency.get(i.id)!;
    if(p.length===1&&adjacency.get(p[0])?.length===1)pairs.set(i.id+':0',p[0]+':0');
  }
  return pairs;
}
export function neighborhoodOf(l:Layout,key:string):Map<string,Neighborhood>{
  const seats=spatialSeats(l),reference=seats.find(s=>s.key===key);
  return new Map(reference?seats.filter(s=>s.key!==key).map(s=>[s.key,neighborhood(reference,s)]):[]);
}
export function moveSelection(l:Layout,ids:readonly number[],dx:number,dy:number):Layout{
  const selected=l.items.filter(i=>ids.includes(i.id));
  if(!selected.length)return l;
  const minX=Math.min(...selected.map(i=>i.x)),minY=Math.min(...selected.map(i=>i.y));
  const maxX=Math.max(...selected.map(i=>i.x+size(i.kind,i.rotation)[0])),maxY=Math.max(...selected.map(i=>i.y+size(i.kind,i.rotation)[1]));
  dx=Math.max(-minX,Math.min(l.width-maxX,Math.round(dx)));
  dy=Math.max(-minY,Math.min(l.height-maxY,Math.round(dy)));
  return {...l,items:l.items.map(i=>ids.includes(i.id)?{...i,x:i.x+dx,y:i.y+dy}:i)};
}
export function rotateSelection(l:Layout,ids:readonly number[]):Layout{
  return {...l,items:l.items.map(i=>{
    if(!ids.includes(i.id))return i;
    const rotation=(i.rotation+1)%4,[w,h]=size(i.kind,rotation);
    return {...i,rotation,x:Math.min(i.x,l.width-w),y:Math.min(i.y,l.height-h)};
  })};
}
export function addFurniture(l:Layout,kind:Kind):{layout:Layout;ids:number[]}|null{
  if(l.items.length>=400||l.nextItemId>=1e9)return null;
  const [w,h]=size(kind);
  const corners=kind==='board'||kind==='desk'?[[Math.floor((l.width-w)/2),1],[1,1]]:[[1,5],[1,1]];
  for(let y=0;y+h<=l.height;y++)for(let x=0;x+w<=l.width;x++)corners.push([x,y]);
  for(const [x,y] of corners){
    const item=newItem(l.nextItemId,kind,x,y);
    if(within(l,item)&&!l.items.some(i=>overlaps(i,item)))return {layout:{...l,nextItemId:l.nextItemId+1,items:[...l.items,item]},ids:[item.id]};
  }
  return null;
}
export function duplicateSelection(l:Layout,ids:readonly number[]):{layout:Layout;ids:number[]}|null{
  const chosen=l.items.filter(i=>ids.includes(i.id));
  if(!chosen.length||l.items.length+chosen.length>400||l.nextItemId+chosen.length>1e9)return null;
  const minX=Math.min(...chosen.map(i=>i.x)),minY=Math.min(...chosen.map(i=>i.y));
  const spanX=Math.max(...chosen.map(i=>i.x+size(i.kind,i.rotation)[0]))-minX;
  const spanY=Math.max(...chosen.map(i=>i.y+size(i.kind,i.rotation)[1]))-minY;
  const origins=[[minX+spanX+1,minY],[minX,minY+spanY+1]];
  for(let y=0;y+spanY<=l.height;y++)for(let x=0;x+spanX<=l.width;x++)origins.push([x,y]);
  for(const [x,y] of origins){
    const copies=chosen.map((i,n)=>({...i,id:l.nextItemId+n,x:i.x-minX+x,y:i.y-minY+y,seats:i.seats.map(s=>({...s}))}));
    if(copies.every(i=>within(l,i)&&!l.items.some(j=>overlaps(i,j))))return {layout:{...l,nextItemId:l.nextItemId+copies.length,items:[...l.items,...copies]},ids:copies.map(i=>i.id)};
  }
  return null;
}
export function resizeLayout(l:Layout,width:number,height:number):Layout|null{
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<12||height<12||width>80||height>80)return null;
  const resized={...l,width,height};
  return l.items.every(i=>within(resized,i))?resized:null;
}
export function warnings(l:Layout):string[]{
  const messages:string[]=[];
  const boards=l.items.filter(i=>i.kind==='board');
  if(!boards.length)messages.push('Aucun tableau : les zones automatiques ne peuvent pas être déterminées.');
  if(boards.length>1)messages.push('Plusieurs tableaux : le premier ajouté sert de référence aux zones automatiques.');
  if(!capacity(l))messages.push('Aucune place disponible.');
  if(overlapIds(l).size)messages.push('Des éléments se chevauchent.');
  const z=effectiveZones(l);
  if(capacity(l)>0&&!l.items.some(i=>i.seats.some((s,n)=>!s.blocked&&z.get(i.id+':'+n)==='first')))messages.push('Aucune place disponible au premier rang.');
  return messages;
}
