import {pupilNames,type NameMode,type Plan} from './plans.ts';
import {size,seatPoint,type Layout} from './rooms.ts';
export type View='pupil'|'teacher';
export type Paper='A5'|'A4'|'A3';
export type Orientation='auto'|'portrait'|'landscape';
export type Preferences={view:View;paper:Paper;orientation:Orientation;names:NameMode;color:boolean;date:boolean;count:boolean;perPage:1|2|4};
export const defaultPreferences:Preferences={view:'teacher',paper:'A4',orientation:'auto',names:'initial',color:false,date:true,count:false,perPage:1};
export type DocumentSource={plan:Plan;className:string;roomName:string;groupName:string};
export type Rect={kind:'rect';x:number;y:number;w:number;h:number;fill:string;stroke:string;line:number};
export type Label={kind:'text';x:number;y:number;w:number;h:number;size:number;value:string;fill:string};
export type Element=Rect|Label;
export type Scene={width:number;height:number;elements:Element[]};
export type DocumentPage=Scene&{minNameSize:number};
const black='#17202a',white='#ffffff';
function rect(elements:Element[],x:number,y:number,w:number,h:number,fill:string,stroke=black,line=.035){elements.push({kind:'rect',x,y,w,h,fill,stroke,line});}
function label(elements:Element[],value:string,x:number,y:number,w:number,h:number,max:number,fill=black){
  if(value)elements.push({kind:'text',x,y,w,h,size:Math.min(max,h*.78),value,fill});
}
export function orientation(layout:Layout,view:View){
  const board=layout.items.filter(i=>i.kind==='board').sort((a,b)=>a.id-b.id)[0];
  let turn=0;
  if(board){const [w,h]=size(board.kind,board.rotation);
    if(board.rotation%2===0)turn=board.y+h/2>layout.height/2?2:0;
    else turn=board.x+w/2>layout.width/2?3:1;
  }
  if(view==='teacher')turn=(turn+2)%4;
  const W=layout.width,H=layout.height;
  const point=(x:number,y:number):[number,number]=>turn===1?[H-y,x]:turn===2?[W-x,H-y]:turn===3?[y,W-x]:[x,y];
  return {point,width:turn%2?H:W,height:turn%2?W:H};
}
function lines(name:string):string[]{
  const words=name.split(/\s+/);
  if(words.length<2||name.length<=12)return [name];
  let best=1;for(let i=2;i<words.length;i++)if(Math.abs(words.slice(0,i).join(' ').length-words.slice(i).join(' ').length)<Math.abs(words.slice(0,best).join(' ').length-words.slice(best).join(' ').length))best=i;
  return [words.slice(0,best).join(' '),words.slice(best).join(' ')];
}
function markers(s:Plan['students'][number]):string{
  return [s.placement!=='free'?(s.placement.startsWith('first_')?'1R':'AV')+(s.placement.endsWith('_required')?'!':''):null,s.talk==='very_high'?'B2':s.talk==='high'?'B1':null,s.solo!=='free'?'S'+(s.solo==='required'?'!':''):null,s.sex==='boy'?'G':s.sex==='girl'?'F':null].filter(Boolean).join(' ');
}
// No student records, internal identifiers, relations, lock state, or bench labels in the result.
export function makeScene(source:DocumentSource,prefs:Preferences,confidential=false,projection=false):Scene{
  const {plan}=source,layout=plan.layout,o=orientation(layout,prefs.view);
  const elements:Element[]=[],header=projection?2.1:3.1,footer=confidential?2.3:0;
  const width=o.width+1,height=o.height+header+footer+.5;
  const title=[source.className,source.groupName,source.roomName,projection?'':plan.name].filter(Boolean).join(' · ');
  label(elements,title,width/2,.7,width-.8,1.15,.85);
  if(!projection){
    label(elements,[prefs.date?(plan.validatedAt?new Date(plan.validatedAt).toLocaleDateString('fr-FR'):'Brouillon'):'',prefs.count?plan.entries.filter(e=>e.seatKey!==null).length+' élèves placés':'',confidential?'Document confidentiel — usage enseignant':''].filter(Boolean).join(' · '),width/2,1.85,width-.8,.9,.57);
  }
  const names=pupilNames(plan.students,prefs.names),students=new Map(plan.students.map(s=>[s.id,s])),entries=new Map(plan.entries.filter(e=>e.seatKey!==null).map(e=>[e.seatKey,e.studentId]));
  const offset=(x:number,y:number)=>{const p=o.point(x,y);return [p[0]+.5,p[1]+header] as const;};
  for(const item of layout.items){
    const [w,h]=size(item.kind,item.rotation),a=offset(item.x,item.y),b=offset(item.x+w,item.y+h);
    const x=Math.min(a[0],b[0]),y=Math.min(a[1],b[1]),ww=Math.abs(a[0]-b[0]),hh=Math.abs(a[1]-b[1]);
    const fill=item.kind==='board'?(prefs.color?'#344d62':'#29313a'):item.kind==='desk'?(prefs.color?'#dce7ef':'#eeeeee'):item.kind==='obstacle'?'#d4d4d4':white;
    rect(elements,x,y,ww,hh,fill);
    if(!item.seats.length){
      label(elements,item.kind==='board'?'Tableau':item.kind==='desk'?'Bureau':'',x+ww/2,y+hh/2,ww-.2,hh-.1,.63,item.kind==='board'?white:black);
      continue;
    }
    for(const [index,seat] of item.seats.entries()){
      const [cx,cy]=offset(...seatPoint(item,index)),id=entries.get(item.id+':'+index);
      rect(elements,cx-1,cy-1,2,2,seat.blocked?'#dddddd':id!==undefined&&prefs.color?'#eaf0f5':white);
      if(seat.blocked){label(elements,'×',cx,cy,1.5,1.5,.9);continue;}
      if(id===undefined)continue;
      const name=names.get(id)??'Élève',tags=confidential&&students.has(id)?markers(students.get(id)!):'',parts=lines(name);
      const h=tags?1.18:1.75,step=h/parts.length;
      parts.forEach((part,i)=>label(elements,part,cx,cy-h/2+(i+.5)*step-(tags ? .25 : 0),1.82,step,.55));
      if(tags)label(elements,tags,cx,cy+.68,1.82,.38,.28);
    }
  }
  if(confidential){
    label(elements,'1R : 1er rang · AV : avant · ! : impératif · B1/B2 : bavardage',width/2,height-1.42,width-.8,.65,.46);
    label(elements,'S : seul · G/F : garçon/fille',width/2,height-.65,width-.8,.65,.46);
  }
  return {width,height,elements};
}
export function projectionScene(source:DocumentSource,prefs:Preferences):Scene{return makeScene(source,{...prefs,view:prefs.view,color:false,date:false,count:false},false,true);}
const paperSizes:Record<Paper,[number,number]>={A5:[419.53,595.28],A4:[595.28,841.89],A3:[841.89,1190.55]};
function pageSize(prefs:Preferences,scenes:Scene[]):[number,number]{
  const [w,h]=paperSizes[prefs.perPage===1?prefs.paper:'A4'];
  if(prefs.orientation==='portrait')return [w,h];if(prefs.orientation==='landscape')return [h,w];
  const score=(pw:number,ph:number)=>{const [cols,rows]=grid(prefs.perPage,pw,ph);return Math.min(...scenes.map(s=>Math.min((pw-42-(cols-1)*12)/cols/s.width,(ph-42-(rows-1)*12)/rows/s.height)));};
  return score(w,h)>=score(h,w)?[w,h]:[h,w];
}
function grid(n:number,w:number,h:number):[number,number]{return n===4?[2,2]:n===2?(w>h?[2,1]:[1,2]):[1,1];}
export function fontSize(e:Label,measure:(t:string)=>number=(t=>Array.from(t).length*.65)):number{return Math.min(e.size,e.w/Math.max(.01,measure(e.value)));}
export function pagesFor(scenes:Scene[],prefs:Preferences):DocumentPage[]{
  if(!scenes.length)return [];
  const [width,height]=pageSize(prefs,scenes),[cols,rows]=grid(prefs.perPage,width,height),cw=(width-42-(cols-1)*12)/cols,ch=(height-42-(rows-1)*12)/rows,pages:DocumentPage[]=[];
  for(let start=0;start<scenes.length;start+=prefs.perPage){
    const elements:Element[]=[];let minNameSize=Infinity;
    scenes.slice(start,start+prefs.perPage).forEach((s,i)=>{
      const scale=Math.min(cw/s.width,ch/s.height),ox=21+(i%cols)*(cw+12)+(cw-s.width*scale)/2,oy=21+Math.floor(i/cols)*(ch+12)+(ch-s.height*scale)/2;
      for(const e of s.elements){
        if(e.kind==='rect')elements.push({...e,x:ox+e.x*scale,y:oy+e.y*scale,w:e.w*scale,h:e.h*scale,line:e.line*scale});
        else {const t={...e,x:ox+e.x*scale,y:oy+e.y*scale,w:e.w*scale,h:e.h*scale,size:e.size*scale};elements.push(t);if(e.w<=1.82&&e.size>.3&&e.value!=='×')minNameSize=Math.min(minNameSize,fontSize(t));}
      }
    });
    pages.push({width,height,elements,minNameSize});
  }
  return pages;
}
const escape=(s:string)=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;');
export function svg(scene:Scene):string{
  const ctx=typeof document!=='undefined'?document.createElement('canvas').getContext('2d'):null;
  if(ctx)ctx.font='100px Arial, sans-serif';
  const fit=(e:Label)=>fontSize(e,ctx?t=>ctx.measureText(t).width/100:undefined);

  return '<svg xmlns="http://www.w3.org/2000/svg" width="'+scene.width+'" height="'+scene.height+'" viewBox="0 0 '+scene.width+' '+scene.height+'" role="img"><rect width="100%" height="100%" fill="white"/>'+scene.elements.map(e=>e.kind==='rect'?'<rect x="'+e.x+'" y="'+e.y+'" width="'+e.w+'" height="'+e.h+'" fill="'+e.fill+'" stroke="'+e.stroke+'" stroke-width="'+e.line+'"/>':'<text x="'+e.x+'" y="'+e.y+'" dy=".32em" text-anchor="middle" font-family="Arial, sans-serif" font-size="'+fit(e)+'" fill="'+e.fill+'">'+escape(e.value)+'</text>').join('')+'</svg>';
}
export function suggestedName(sources:DocumentSource[],extension:string):string{
  const s=sources[0],stem=sources.length===1?[s.className,s.groupName,s.roomName,s.plan.name].filter(Boolean).join('_'):'Plans-de-classe';
  return stem.replace(/[<>:"/\\|?*\x00-\x1f]/g,'-').replace(/\s+/g,'_').replace(/^[.]+|[. ]+$/g,'').slice(0,100)+'.'+extension;
}
export function readPreferences():Preferences{
  try{const p=JSON.parse(localStorage.getItem('pdc-documents')??'{}');return {view:['pupil','teacher'].includes(p.view)?p.view:defaultPreferences.view,paper:['A5','A4','A3'].includes(p.paper)?p.paper:'A4',orientation:['auto','portrait','landscape'].includes(p.orientation)?p.orientation:'auto',names:['first','initial','full','lastFirst'].includes(p.names)?p.names:'initial',color:p.color===true,date:p.date!==false,count:p.count===true,perPage:[1,2,4].includes(p.perPage)?p.perPage:1};}catch{return {...defaultPreferences};}
}
