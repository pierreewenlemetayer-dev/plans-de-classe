export type Kind='single'|'double'|'board'|'desk'|'obstacle';
export type Zone='auto'|'first'|'front'|'rest';
export type Seat={blocked:boolean;zone:Zone};
export type Item={id:number;kind:Kind;x:number;y:number;rotation:number;seats:Seat[]};
export type Layout={width:number;height:number;nextItemId:number;items:Item[]};
export type Room={id:number;name:string;layout:Layout};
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
// Initial auto-zone heuristic, deliberately correctable for non-row layouts.
// Board nearest edge defines the front axis; blocked seats do not shift rows.
export function effectiveZones(l:Layout):Map<string,EffectiveZone>{
  const result=new Map<string,EffectiveZone>();
  const board=l.items.filter(i=>i.kind==='board').sort((a,b)=>a.id-b.id)[0];
  const [bw,bh]=board?size('board',board.rotation):[0,0];
  const horizontal=board&&board.rotation%2===0;
  const center=board?(horizontal?board.y+bh/2:board.x+bw/2):0;
  const direction=center<(horizontal?l.height:l.width)/2?1:-1;
  const seats=l.items.flatMap(i=>i.seats.map((s,index)=>{
    const point=seatPoint(i,index);const depth=board?(horizontal?point[1]:point[0])*direction-center*direction:0;
    return {key:i.id+':'+index,s,depth};
  }));
  const first=seats.length?Math.min(...seats.map(s=>s.depth)):0;
  for(const {key,s,depth} of seats)result.set(key,s.zone!=='auto'?s.zone:!board?'rest':depth-first<=1?'first':depth-first<=6?'front':'rest');
  return result;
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
