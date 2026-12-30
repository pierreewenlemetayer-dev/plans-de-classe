import {effectiveZones,neighborhood,partnerKeys,size,spatialSeats,type Layout,type SpatialSeat,type EffectiveZone} from './rooms.ts';
import type {Entry,PlacementStudent} from './placement.ts';

/** Only validated snapshots from the selected class. No pupil names necessary for the optimizer. */
export type HistoryPlan={id:number;classId:number;groupId:number|null;roomId:number;name:string;validatedAt:string;layout:Layout;entries:Entry[]};
export type HistoryContext={roomId:number;plans:HistoryPlan[];referenceId?:number};
export type Position={seat:SpatialSeat;zone:EffectiveZone|null;depth:number|null;lateral:number|null;side:number|null;partnerKey:string|null};
export type Observation={position:Position|null;partnerId:number|null};
export type Snapshot={plan:HistoryPlan;observations:Map<number,Observation>;placed:number[]};

export function orderedHistory(plans:HistoryPlan[]):HistoryPlan[]{
  const unique=new Map<number,HistoryPlan>();
  for(const p of plans)if(Number.isSafeInteger(p.id)&&p.id>0&&Number.isFinite(Date.parse(p.validatedAt))&&!unique.has(p.id))unique.set(p.id,p);
  return [...unique.values()].sort((a,b)=>Date.parse(b.validatedAt)-Date.parse(a.validatedAt)||b.id-a.id);
}
export function positions(layout:Layout):Map<string,Position>{
  const seats=spatialSeats(layout),zones=effectiveZones(layout),partners=partnerKeys(layout);
  const board=layout.items.filter(i=>i.kind==='board').sort((a,b)=>a.id-b.id)[0];
  const maxRank=Math.max(1,...seats.map(s=>s.rank??1));
  // Relative left/right is from a pupil looking toward the board, not the
  // underlying canvas coordinates. Depth uses physical ranks across room sizes.
  const horizontal=board&&board.rotation%2===0;
  const [bw,bh]=board?size('board',board.rotation):[0,0];
  const front=board?(horizontal?board.y+bh/2<layout.height/2:board.x+bw/2<layout.width/2):false;
  const lateral=(s:SpatialSeat):number|null=>!board?null:Math.round(100*(horizontal?(front?s.x/layout.width:1-s.x/layout.width):(front?1-s.y/layout.height:s.y/layout.height)));
  const byKey=new Map(seats.map(s=>[s.key,s]));
  const result=new Map<string,Position>();
  for(const s of seats){
    const partnerKey=partners.get(s.key)??null,p=partnerKey?byKey.get(partnerKey):undefined;
    const x=lateral(s),px=p?lateral(p):null;
    result.set(s.key,{seat:s,zone:board||s.zone!=='auto'?zones.get(s.key)??null:null,depth:s.rank!==null&&maxRank>1?Math.round(100*(s.rank-1)/(maxRank-1)):null,lateral:x,side:x!==null&&px!==null&&x!==px?Math.sign(x-px):null,partnerKey});
  }
  return result;
}
export function snapshot(plan:HistoryPlan):Snapshot{
  const pos=positions(plan.layout),owner=new Map<string,number>(),observations=new Map<number,Observation>();
  for(const e of plan.entries){
    if(observations.has(e.studentId))continue;
    const p=e.seatKey!==null?pos.get(e.seatKey):undefined;
    // Storage guarantees valid assignments; a malformed optional snapshot must
    // never turn a blocked seat or duplicate occupant into historical evidence.
    const occupied=p&&!p.seat.blocked&&!owner.has(p.seat.key)?p:null;
    observations.set(e.studentId,{position:occupied,partnerId:null});
    if(occupied)owner.set(occupied.seat.key,e.studentId);
  }
  const placed:number[]=[];
  for(const [id,o] of observations)if(o.position){placed.push(id);o.partnerId=owner.get(o.position.partnerKey??'')??null;}
  return {plan,observations,placed};
}
export function immediate(a:Observation,b:Observation):boolean{
  if(!a.position||!b.position)return false;
  const d=neighborhood(a.position.seat,b.position.seat);
  return d==='sameTable'||d==='immediate';
}
export function relevantHistory(plans:HistoryPlan[],ids:Iterable<number>):HistoryPlan[]{
  const pupils=new Set(ids);
  return orderedHistory(plans).filter(p=>p.entries.some(e=>e.seatKey!==null&&pupils.has(e.studentId)));
}
/** Most recent relevant plan in the current room, otherwise latest elsewhere. */
export function previousHistory(plans:HistoryPlan[],roomId:number,ids:Iterable<number>):HistoryPlan|undefined{
  const relevant=relevantHistory(plans,ids);
  return relevant.find(p=>p.roomId===roomId)??relevant[0];
}
/** Recency is counted per opportunity (actual placement, or both actually
 * seated for pair observations). All older observations still contribute. */
const recency=(i:number)=>i===0?8:i===1?4:i<4?2:1;
type Burden={depthSum:number;depthN:number;solo:number;exposure:number;n:number};
export type HistoryCosts={
  active:boolean;reference:boolean;
  unary:Float64Array;pair:Float64Array;near:Float64Array;
  solo:number[];exposure:number[];
  refPairs:Int32Array;refNeighbors:Uint8Array;
  refDepth:Uint8Array;refLateral:Uint8Array;refSide:Uint8Array;
  refDepthMissing:Uint8Array;refLateralMissing:Uint8Array;
  refPairCount:number;refNeighborCount:number;
};
const matrix=(n:number,m:number)=>new Float64Array(n*m);
function center(values:(number|null)[],scale:number):number[]{
  const observed=values.filter((v):v is number=>v!==null);
  const mean=observed.length?observed.reduce((a,b)=>a+b,0)/observed.length:0;
  return values.map(v=>v===null?0:Math.round((v-mean)*scale));
}
/** Compile historical evidence into bounded, indexed costs once per search.
 * Neither plan count nor date parsing is on the optimization hot path. */
export function compileHistory(context:HistoryContext|undefined,renewal:boolean,students:PlacementStudent[],layout:Layout,seats:SpatialSeat[]):HistoryCosts{
  const n=students.length,m=seats.length,empty=():HistoryCosts=>({
    active:false,reference:false,unary:matrix(0,0),pair:matrix(0,0),near:matrix(0,0),solo:[],exposure:[],
    refPairs:new Int32Array(0),refNeighbors:new Uint8Array(0),refDepth:new Uint8Array(0),refLateral:new Uint8Array(0),refSide:new Uint8Array(0),
    refDepthMissing:new Uint8Array(0),refLateralMissing:new Uint8Array(0),refPairCount:0,refNeighborCount:0
  });
  const result=empty();
  if(!context)return result;
  const ordered=orderedHistory(context.plans);
  const selected=context.referenceId===undefined?undefined:ordered.find(p=>p.id===context.referenceId);
  if(context.referenceId!==undefined&&!selected)throw new Error('Plan de référence introuvable.');
  if(!selected&&!renewal)return result;
  const index=new Map(students.map((s,i)=>[s.id,i])),target=positions(layout),current=seats.map(s=>target.get(s.key)!);
  const relevant=ordered.filter(p=>p.entries.some(e=>e.seatKey!==null&&index.has(e.studentId)));
  if(selected){
    const ref=snapshot(selected);
    result.reference=true;
    result.refPairs=new Int32Array(n).fill(-1);result.refNeighbors=new Uint8Array(n*n);
    result.refDepth=new Uint8Array(n*m);result.refLateral=new Uint8Array(n*m);result.refSide=new Uint8Array(n*m);
    result.refDepthMissing=new Uint8Array(n);result.refLateralMissing=new Uint8Array(n);
    for(let i=0;i<n;i++){
      const a=ref.observations.get(students[i].id);if(!a?.position)continue;
      const peer=a.partnerId===null?undefined:index.get(a.partnerId);
      if(peer!==undefined){result.refPairs[i]=peer;if(peer>i)result.refPairCount++;}
      if(a.position.depth!==null&&current.some(p=>p.depth!==null))result.refDepthMissing[i]=100;
      if(a.position.lateral!==null&&current.some(p=>p.lateral!==null))result.refLateralMissing[i]=100;
      for(let j=0;j<m;j++){
        const b=current[j];
        result.refDepth[i*m+j]=a.position.depth!==null&&b.depth!==null?Math.abs(a.position.depth-b.depth):0;
        result.refLateral[i*m+j]=a.position.lateral!==null&&b.lateral!==null?Math.abs(a.position.lateral-b.lateral):0;
        result.refSide[i*m+j]=a.position.side!==null&&b.side!==null&&a.position.side!==b.side?1:0;
      }
      for(let k=0;k<i;k++){
        const b=ref.observations.get(students[k].id);
        if(b&&a.partnerId!==students[k].id&&immediate(a,b)){result.refNeighbors[i*n+k]=result.refNeighbors[k*n+i]=1;result.refNeighborCount++;}
      }
    }
    return result;
  }
  if(!relevant.length)return result;
  result.active=true;result.unary=matrix(n,m);result.pair=matrix(n,n);result.near=matrix(n,n);
  const pupilSeen=new Uint32Array(n),roomSeen=new Uint32Array(n),pairSeen=new Uint32Array(n*n);
  const burden:Burden[]=Array.from({length:n},()=>({depthSum:0,depthN:0,solo:0,exposure:0,n:0}));
  for(const p of relevant){
    const s=snapshot(p),sameRoom=p.roomId===context.roomId;
    const placed=s.placed.flatMap(id=>index.has(id)?[index.get(id)!]:[]);
    for(const i of placed){
      const o=s.observations.get(students[i].id)!,pos=o.position!,w=recency(pupilSeen[i]++)*(sameRoom?2:1);
      const seatW=sameRoom?2*recency(roomSeen[i]++):0;
      const b=burden[i];b.n++;
      if(pos.depth!==null){b.depthSum+=pos.depth/100;b.depthN++;}
      if(o.partnerId===null)b.solo++;
      if(placed.some(k=>k!==i&&students[k].talk==='very_high'&&(o.partnerId===students[k].id||immediate(o,s.observations.get(students[k].id)!))))b.exposure++;
      for(let j=0;j<m;j++){
        const target=current[j];
        if(sameRoom&&pos.seat.key===target.seat.key)result.unary[i*m+j]+=3*seatW;
        if(pos.zone!==null&&pos.zone===target.zone)result.unary[i*m+j]+=w;
      }
    }
    for(let a=0;a<placed.length;a++)for(let b=0;b<a;b++){
      const i=placed[a],k=placed[b],key=Math.min(i,k)*n+Math.max(i,k);
      const weight=recency(pairSeen[key]++)*(sameRoom?2:1);
      const x=s.observations.get(students[i].id)!,y=s.observations.get(students[k].id)!;
      if(x.partnerId===students[k].id){result.pair[i*n+k]+=5*weight;result.pair[k*n+i]+=5*weight;}
      if(x.partnerId===students[k].id||immediate(x,y)){result.near[i*n+k]+=2*weight;result.near[k*n+i]+=2*weight;}
    }
  }
  // Equity is relative among observed pupils, not a fictional history for newcomers.
  // Repeat costs combine frequency and recency; equity adds centered, modest
  // burdens. Current pedagogical needs and explicit occupation remain higher tiers.
  const depth=center(burden.map(b=>b.depthN?b.depthSum/b.depthN:null),24);
  result.solo=center(burden.map((b,i)=>b.n&&students[i].solo==='free'?b.solo/b.n:null),20);
  result.exposure=center(burden.map(b=>b.n?b.exposure/b.n:null),20);
  for(let i=0;i<n;i++)for(let j=0;j<m;j++)if(current[j].depth!==null)result.unary[i*m+j]+=Math.round(depth[i]*current[j].depth!/100);
  return result;
}

export type Comparison={common:number;places:number|null;zones:number;knownZones:number;pairs:number;knownPairs:number;neighbors:number;knownNeighbors:number};
/** Comparable denominators only: both plans have a placed pupil; exact seat
 * IDs never compare across rooms. Distinct unordered pairs counted once. */
export function compareHistory(previous:HistoryPlan,roomId:number,layout:Layout,entries:Entry[]):Comparison{
  const old=snapshot(previous),now=snapshot({...previous,roomId,layout,entries});
  const common=now.placed.filter(id=>old.observations.get(id)?.position),set=new Set(common);
  let places=0,zones=0,knownZones=0,pairs=0,knownPairs=0,neighbors=0,knownNeighbors=0;
  for(let a=0;a<common.length;a++){
    const id=common[a],before=old.observations.get(id)!,after=now.observations.get(id)!;
    if(before.position!.seat.key===after.position!.seat.key)places++;
    if(before.position!.zone!==null&&after.position!.zone!==null){knownZones++;if(before.position!.zone===after.position!.zone)zones++;}
    if(before.partnerId!==null&&set.has(before.partnerId)&&before.partnerId<id){knownPairs++;if(after.partnerId===before.partnerId)pairs++;}
    for(let b=0;b<a;b++){
      const k=common[b],o=old.observations.get(k)!,v=now.observations.get(k)!;
      if(before.partnerId!==k&&immediate(before,o)){knownNeighbors++;if(immediate(after,v)||after.partnerId===k)neighbors++;}
    }
  }
  return {common:common.length,places:previous.roomId===roomId?places:null,zones,knownZones,pairs,knownPairs,neighbors,knownNeighbors};
}
export function pupilHistory(plans:HistoryPlan[],id:number){
  const rows=orderedHistory(plans).flatMap(p=>{const o=snapshot(p).observations.get(id);return o?[{plan:p,observation:o}]:[];});
  const placed=rows.filter(r=>r.observation.position!==null);
  return {rows,placed:placed.length,distinctSeats:new Set(placed.map(r=>r.plan.roomId+':'+r.observation.position!.seat.key)).size,distinctPartners:new Set(placed.flatMap(r=>r.observation.partnerId===null?[]:[r.observation.partnerId])).size};
}
