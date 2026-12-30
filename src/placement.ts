import {effectiveZones,neighborhood,overlapIds,partnerKeys,spatialSeats,within,type Layout,type SpatialSeat,type EffectiveZone} from './rooms.ts';
import type {Student,Relation,Strength} from './roster.ts';
import {compileHistory,type HistoryContext,type HistoryCosts} from './history.ts';

/** Pure local engine: no database, DOM, or network. A seat ID is scoped to its room. */
export type PlacementStudent=Pick<Student,'id'|'active'|'sex'|'placement'|'talk'|'solo'>;
export type Entry={studentId:number;seatKey:string|null};
export type Lock={studentId:number;seatKey:string};
export type Settings={occupation:'spread'|'front';talkative:boolean;mixedPairs:boolean;generalMix:boolean;renewal:boolean};
export const defaultSettings:Settings={occupation:'spread',talkative:true,mixedPairs:false,generalMix:false,renewal:true};
export type PlacementInput={layout:Layout;students:PlacementStudent[];relations:Relation[];settings?:Partial<Settings>;locks?:Lock[];allowPartial?:boolean;previousProposal?:Entry[];history?:HistoryContext};
export type IssueCode='first'|'front'|'solo'|'avoid_pair'|'avoid_near'|'pair';
export type Issue={code:IssueCode;strength:Strength;studentIds:number[];status:'violated'|'unassessed';reason:string};
export type Proof={code:'firstCapacity'|'frontCapacity'|'soloCapacity'|'pairCapacity'|'requiredCapacity'|'contradiction'|'multiplePartners'|'noPair'|'locked'|'exhaustive';studentIds:number[];message:string};
export type Counts={total:number;satisfied:number;violated:number;unassessed:number};
export type Report={count:number;placed:number;capacity:number;free:number;unplaced:number[];required:Counts;preferred:Counts;issues:Issue[];talkativePairs:number;mixedPairs:number;sameSexPairs:number;warnings:string[]};
/** Smaller is better, lexicographically. No lower-tier benefit can outweigh an earlier tier. */
export type Score=readonly [unplaced:number,required:number,requiredGap:number,preferred:number,preferredGap:number,talk:number,referencePairs:number,referenceNeighbors:number,referenceDepth:number,referenceLateral:number,referenceSide:number,mix:number,generalMix:number,occupation:number,history:number,repeat:number];
export type SearchState='searching'|'complete'|'cancelled'|'timeLimit'|'evaluationLimit';
export type PlacementResult={entries:Entry[];report:Report;score:Score;feasibility:'satisfied'|'provenImpossible'|'notFound';proofs:Proof[];optimal:boolean;state:SearchState;method:'exact'|'heuristic';evaluations:number;feasibilityNodes:number;elapsedMs:number;seed:number};
export type SearchOptions={seed?:number;timeMs?:number;maxEvaluations?:number;exactLimit?:number;batchSize?:number;shouldCancel?:()=>boolean};
export class PlacementError extends Error{
  readonly code:'capacity'|'lock'|'layout'|'students'|'relation'|'assignment'|'settings';
  constructor(code:PlacementError['code'],message:string){super(message);this.name='PlacementError';this.code=code;}
}

type Rule={a:number;b:number;kind:Relation['kind'];strength:Strength};
type Compiled={
  students:PlacementStudent[];seats:SpatialSeat[];zone:EffectiveZone[];settings:Settings;rules:Rule[];
  locks:number[];unlocked:number[];lockedSeats:Set<number>;previous:number[];previousPartner:number[];
  partners:Int32Array;near:Uint8Array;firstGap:number[];frontGap:number[];rankGroup:number[];xGroup:number[];yGroup:number[];
  rankCapacity:number[];xCapacity:number[];yCapacity:number[];frontCost:number[];warnings:string[];proofs:Proof[];
  indexOf:Map<number,number>;seatOf:Map<string,number>;talk:number[];sex:number[];history:HistoryCosts;
};
const valid=(value:string,options:readonly string[])=>options.includes(value);
function fail(code:PlacementError['code'],message:string):never{throw new PlacementError(code,message);}
const emptyCounts=():Counts=>({total:0,satisfied:0,violated:0,unassessed:0});
function group(values:number[]):{indices:number[];counts:number[]}{
  const keys=new Map<number,number>(),counts:number[]=[];
  const indices=values.map(value=>{if(!keys.has(value)){keys.set(value,keys.size);counts.push(0);}const i=keys.get(value)!;counts[i]++;return i;});
  return {indices,counts};
}
function compile(input:PlacementInput):Compiled{
  const l=input.layout,ids=new Set<number>();
  if(!Number.isInteger(l.width)||!Number.isInteger(l.height)||l.width<12||l.width>80||l.height<12||l.height>80||l.items.length>400||!Number.isInteger(l.nextItemId)||l.nextItemId<1||l.nextItemId>1e9)fail('layout','Dimensions de salle invalides.');
  for(const i of l.items){
    const count=i.kind==='double'?2:i.kind==='single'?1:0;
    if(!Number.isInteger(i.id)||i.id<=0||i.id>=l.nextItemId||ids.has(i.id)||!valid(i.kind,['single','double','board','desk','obstacle'])||!Number.isInteger(i.rotation)||i.rotation<0||i.rotation>3||!within(l,i)||i.seats.length!==count||i.seats.some(s=>typeof s.blocked!=='boolean'||!valid(s.zone,['auto','first','front','rest'])))fail('layout','Mobilier ou place invalide.');
    ids.add(i.id);
  }
  if(overlapIds(l).size)fail('layout','Des éléments se chevauchent. Corrige la configuration de la salle avant de générer.');
  const settings={...defaultSettings,...input.settings};
  if(!valid(settings.occupation,['front','spread'])||[settings.talkative,settings.mixedPairs,settings.generalMix,settings.renewal].some(v=>typeof v!=='boolean'))fail('settings','Réglages de génération invalides.');
  const students=input.students.filter(s=>s.active).slice().sort((a,b)=>a.id-b.id);
  if(!students.length)fail('students','Aucun élève actif à placer.');
  const indexOf=new Map<number,number>();
  students.forEach((s,i)=>{
    if(!Number.isSafeInteger(s.id)||s.id<=0||indexOf.has(s.id)||!valid(s.sex,['unknown','boy','girl'])||!valid(s.placement,['free','first_required','first_preferred','front_required','front_preferred'])||!valid(s.talk,['ordinary','high','very_high'])||!valid(s.solo,['free','required','preferred']))fail('students','Identité ou caractéristique d’élève invalide.');
    indexOf.set(s.id,i);
  });
  const all=spatialSeats(l),zones=effectiveZones(l),seats=all.filter(s=>!s.blocked),m=seats.length,n=students.length,seatOf=new Map(seats.map((s,i)=>[s.key,i]));
  const zone=seats.map(s=>zones.get(s.key)??'rest');
  const warnings:string[]=[];
  const boardCount=l.items.filter(i=>i.kind==='board').length;
  if(!boardCount)warnings.push('Aucun tableau : les zones automatiques ne sont pas définies.');
  if(boardCount>1)warnings.push('Plusieurs tableaux : le premier ajouté sert de référence.');
  if(!m)warnings.push('Aucune place disponible.');
  if(!zone.includes('first'))warnings.push('Aucune place disponible au premier rang.');
  if(n>m){
    if(!input.allowPartial)fail('capacity',`Capacité insuffisante : ${n} élèves pour ${m} places disponibles. Autorise explicitement une proposition partielle.`);
    warnings.push(`Capacité insuffisante : au moins ${n-m} élève(s) resteront à placer.`);
  }
  const locks=Array(n).fill(-1) as number[],lockedSeats=new Set<number>();
  for(const lock of input.locks??[]){
    const i=indexOf.get(lock.studentId),j=seatOf.get(lock.seatKey);
    if(i===undefined||j===undefined||locks[i]>=0||lockedSeats.has(j))fail('lock','Verrou incompatible : élève ou place indisponible, ou verrou en double.');
    locks[i]=j;lockedSeats.add(j);
  }
  const unlocked=students.flatMap((_,i)=>locks[i]<0?[i]:[]);
  const rules:Rule[]=[],seen=new Set<string>();
  for(const r of input.relations){
    const a=indexOf.get(r.studentA),b=indexOf.get(r.studentB);
    if(a===undefined||b===undefined)continue; // other group or retired pupil
    if(a===b||!valid(r.kind,['avoid_pair','avoid_near','pair'])||!valid(r.strength,['required','preferred']))fail('relation','Relation entre élèves invalide.');
    const key=Math.min(a,b)+':'+Math.max(a,b)+':'+r.kind;
    if(seen.has(key))fail('relation','Relation entre élèves en double.');
    seen.add(key);rules.push({a:Math.min(a,b),b:Math.max(a,b),kind:r.kind,strength:r.strength});
  }
  rules.sort((a,b)=>a.a-b.a||a.b-b.b||a.kind.localeCompare(b.kind));
  const pairKeys=partnerKeys(l),partners=new Int32Array(m).fill(-1),near=new Uint8Array(m*m);
  for(let i=0;i<m;i++){
    partners[i]=seatOf.get(pairKeys.get(seats[i].key)??'')??-1;
    for(let j=0;j<i;j++){
      const v=neighborhood(seats[i],seats[j]);const k=v==='sameTable'?3:v==='immediate'?2:v==='distant'?1:0;
      near[i*m+j]=near[j*m+i]=k;
    }
  }
  // Manual zones remain authoritative. Fallback seeks the nearest geometric rank
  // (or lateral distance when there is no board) even if all target seats are blocked.
  function gap(s:SpatialSeat,target:'first'|'front'):number{
    const eligible=all.filter(a=>target==='first'?zones.get(a.key)==='first':zones.get(a.key)!=='rest');
    if(eligible.length){
      return Math.max(1,Math.min(...eligible.map(a=>s.rank!==null&&a.rank!==null?Math.abs(s.rank-a.rank):Math.ceil(Math.hypot(s.x-a.x,s.y-a.y)/2))));
    }
    return Math.max(1,(s.rank??1)-(target==='first'?1:2));
  }
  const firstGap=seats.map(s=>gap(s,'first')),frontGap=seats.map(s=>gap(s,'front'));
  const ranks=group(seats.map(s=>s.rank??Math.floor(s.y/4)));
  const xs=group(seats.map(s=>Math.floor(s.x/4))),ys=group(seats.map(s=>Math.floor(s.y/4)));
  const frontCost=seats.map((s,i)=>zone[i]==='first'?0:zone[i]==='front'?1:Math.max(2,(s.rank??3)-1));
  const previous=Array(n).fill(-1) as number[],previousOwners=new Map<number,number>();
  for(const e of input.previousProposal??[]){
    const i=indexOf.get(e.studentId),j=e.seatKey===null?undefined:seatOf.get(e.seatKey);
    if(i!==undefined&&j!==undefined&&previous[i]<0&&!previousOwners.has(j)){previous[i]=j;previousOwners.set(j,i);}
  }
  const previousPartner=previous.map(j=>j<0?-1:previousOwners.get(partners[j])??-1);
  const history=compileHistory(input.history,settings.renewal,students,l,seats);
  const c:Compiled={history,students,seats,zone,settings,rules,locks,unlocked,lockedSeats,previous,previousPartner,partners,near,firstGap,frontGap,rankGroup:ranks.indices,xGroup:xs.indices,yGroup:ys.indices,rankCapacity:ranks.counts,xCapacity:xs.counts,yCapacity:ys.counts,frontCost,warnings,proofs:[],indexOf,seatOf,talk:students.map(s=>s.talk==='very_high'?2:s.talk==='high'?1:0),sex:students.map(s=>s.sex==='boy'?1:s.sex==='girl'?2:0)};
  c.proofs=demonstrate(c);
  return c;
}
function demonstrate(c:Compiled):Proof[]{
  const proofs:Proof[]=[],n=c.students.length;
  const add=(code:Proof['code'],indices:number[],message:string)=>proofs.push({code,studentIds:[...new Set(indices)].map(i=>c.students[i].id).sort((a,b)=>a-b),message});
  const first=c.students.flatMap((s,i)=>s.placement==='first_required'?[i]:[]);
  const front=c.students.flatMap((s,i)=>s.placement==='first_required'||s.placement==='front_required'?[i]:[]);
  const maxEligible=(list:number[],eligible:(j:number)=>boolean)=>{
    const satisfiedLocked=list.filter(i=>c.locks[i]>=0&&eligible(c.locks[i])).length;
    const available=c.seats.filter((_,j)=>!c.lockedSeats.has(j)&&eligible(j)).length;
    return satisfiedLocked+Math.min(list.filter(i=>c.locks[i]<0).length,available);
  };
  if(maxEligible(first,j=>c.zone[j]==='first')<first.length)add('firstCapacity',first,'Le nombre de places accessibles au premier rang ne permet pas de satisfaire tous les impératifs correspondants.');
  if(maxEligible(front,j=>c.zone[j]!=='rest')<front.length)add('frontCapacity',front,'Le nombre de places accessibles à l’avant ne permet pas de satisfaire tous les impératifs correspondants.');
  const required=c.rules.filter(r=>r.strength==='required');
  const pairs=required.filter(r=>r.kind==='pair');
  const solo=c.students.flatMap((s,i)=>s.solo==='required'?[i]:[]);
  const unpaired=c.seats.filter((_,i)=>c.partners[i]<0).length;
  const empty=Math.max(0,c.seats.length-n);
  if(solo.length>unpaired+empty)add('soloCapacity',solo,'Le nombre de places seules et de places susceptibles de rester libres est insuffisant pour tous les placements seuls impératifs.');
  const physicalPairs=c.seats.filter((_,i)=>c.partners[i]>i).length;
  if(pairs.length>physicalPairs)add('pairCapacity',pairs.flatMap(r=>[r.a,r.b]),'Le nombre de binômes impératifs dépasse celui des paires de places disponibles.');
  const requiring=[...new Set([...first,...front,...solo,...required.flatMap(r=>[r.a,r.b])])];
  if(requiring.length>c.seats.length)add('requiredCapacity',requiring,'La capacité est insuffisante pour placer tous les élèves concernés par des impératifs.');
  const counts=Array(n).fill(0) as number[];
  for(const r of pairs){
    counts[r.a]++;counts[r.b]++;
    if(required.some(q=>q.a===r.a&&q.b===r.b&&q.kind!=='pair'))add('contradiction',[r.a,r.b],'Ces élèves doivent à la fois former un binôme et être séparés.');
    if(c.students[r.a].solo==='required'||c.students[r.b].solo==='required')add('contradiction',[r.a,r.b],'Un binôme impératif est incompatible avec un placement seul impératif.');
    // Check whether at least one physical pair is compatible with the two locks.
    const possible=c.seats.some((_,j)=>{
      const k=c.partners[j];if(k<0)return false;
      const allowed=(i:number,s:number)=>{
        if(!(c.locks[i]===s||(c.locks[i]<0&&!c.lockedSeats.has(s))))return false;
        const p=c.students[i].placement;
        return p==='first_required'?c.zone[s]==='first':p==='front_required'?c.zone[s]!=='rest':true;
      };
      return allowed(r.a,j)&&allowed(r.b,k);
    });
    if(!possible)add('noPair',[r.a,r.b],'Aucune paire de places disponible ne peut accueillir ce binôme impératif compte tenu des verrous et des zones impératives.');
  }
  counts.forEach((count,i)=>{if(count>1)add('multiplePartners',[i,...pairs.filter(r=>r.a===i||r.b===i).map(r=>r.a===i?r.b:r.a)],'Un élève ne peut avoir qu’un seul binôme à la fois.');});
  for(const r of required){
    const a=c.locks[r.a],b=c.locks[r.b];
    if(a>=0&&b>=0&&relationGap(c,r,a,b)>0)add('locked',[r.a,r.b],'Les deux places verrouillées rendent cette relation impérative impossible.');
  }
  const owner=new Map(c.locks.flatMap((j,i)=>j<0?[]:[[j,i] as const]));
  for(let i=0;i<n;i++)if(c.locks[i]>=0&&c.students[i].solo==='required'){
    const other=owner.get(c.partners[c.locks[i]]);
    if(other!==undefined)add('locked',[i,other],'Deux places d’un même binôme sont verrouillées alors qu’un élève doit être seul.');
  }
  return proofs;
}
function relationGap(c:Compiled,r:Rule,a:number,b:number):number{
  const partnered=c.partners[a]===b;
  if(r.kind==='pair')return partnered?0:1;
  if(r.kind==='avoid_pair')return partnered?1:0;
  return partnered?3:c.near[a*c.seats.length+b];
}
function readEntries(c:Compiled,entries:Entry[]):number[]{
  const values=Array(c.students.length).fill(-1) as number[],seen=new Set<number>(),occupied=new Set<number>();
  for(const e of entries){
    const i=c.indexOf.get(e.studentId);
    if(i===undefined||seen.has(i))fail('assignment','Élève inconnu ou présent deux fois dans le plan.');
    seen.add(i);
    if(e.seatKey!==null){
      const j=c.seatOf.get(e.seatKey);
      if(j===undefined||occupied.has(j))fail('assignment','Place inconnue, bloquée ou occupée deux fois.');
      occupied.add(j);values[i]=j;
    }
  }
  c.locks.forEach((j,i)=>{if(j>=0&&values[i]!==j)fail('lock','Un verrou n’est pas respecté par le plan.');});
  return values;
}
function writeEntries(c:Compiled,values:number[]):Entry[]{
  return c.students.map((s,i)=>({studentId:s.id,seatKey:values[i]<0?null:c.seats[values[i]].key}));
}
function evaluate(c:Compiled,values:number[],detailed=false):{score:Score;report?:Report}{
  const m=c.seats.length,n=c.students.length,owner=new Int32Array(m).fill(-1);
  const placed:number[]=[],unplaced:number[]=[];
  const required=emptyCounts(),preferred=emptyCounts(),issues:Issue[]=[];
  let requiredGap=0,preferredGap=0,requiredBad=0,preferredBad=0;
  function rule(strength:Strength,code:IssueCode,indices:number[],gap:number,unassessed:boolean,reason:string){
    const bad=gap>0||unassessed;
    if(bad){if(strength==='required'){requiredBad++;requiredGap+=Math.max(1,gap);}else{preferredBad++;preferredGap+=Math.max(1,gap);}}
    if(detailed){
      const counts=strength==='required'?required:preferred;counts.total++;
      if(!bad)counts.satisfied++;else{
        const status=unassessed?'unassessed':'violated';counts[status]++;
        issues.push({code,strength,studentIds:indices.map(i=>c.students[i].id),status,reason:unassessed?'Au moins un élève concerné reste à placer.':reason});
      }
    }
  }
  for(let i=0;i<n;i++){const j=values[i];if(j<0)unplaced.push(c.students[i].id);else{owner[j]=i;placed.push(i);}}
  const benchGap=Math.max(2,...c.firstGap,...c.frontGap)+1;
  for(let i=0;i<n;i++){
    const s=c.students[i],j=values[i],missing=j<0;
    if(s.placement!=='free'){
      const first=s.placement.startsWith('first_'),strength=s.placement.endsWith('_required')?'required':'preferred';
      const ok=!missing&&(first?c.zone[j]==='first':c.zone[j]!=='rest');
      rule(strength,first?'first':'front',[i],missing?benchGap:ok?0:first?c.firstGap[j]:c.frontGap[j],missing,first?'La place n’est pas au premier rang.':'La place n’est pas dans la zone avant.');
    }
    if(s.solo!=='free'){
      const partner=missing?-1:c.partners[j],occupied=partner>=0&&owner[partner]>=0;
      rule(s.solo as Strength,'solo',[i],missing?1:occupied?1:0,missing,'La place du binôme est occupée.');
    }
  }
  for(const r of c.rules){
    const a=values[r.a],b=values[r.b],missing=a<0||b<0;
    const reason=r.kind==='pair'?'Les élèves ne forment pas un binôme.':r.kind==='avoid_pair'?'Les élèves forment un binôme.':'Les élèves ne sont pas suffisamment éloignés.';
    rule(r.strength,r.kind,[r.a,r.b],missing?1:relationGap(c,r,a,b),missing,reason);
  }
  let talk=0,talkativePairs=0,mixed=0,sameSex=0,repeat=0,occupation=0,generalMix=0;
  const nr=c.rankCapacity.length,rankOccupancy=new Int32Array(nr),xOccupancy=new Int32Array(c.xCapacity.length),yOccupancy=new Int32Array(c.yCapacity.length);
  const boys=new Int32Array(nr),girls=new Int32Array(nr);let totalBoys=0,totalGirls=0;
  for(const i of placed){
    const j=values[i],r=c.rankGroup[j];rankOccupancy[r]++;xOccupancy[c.xGroup[j]]++;yOccupancy[c.yGroup[j]]++;
    if(c.sex[i]===1){boys[r]++;totalBoys++;}else if(c.sex[i]===2){girls[r]++;totalGirls++;}
    if(c.settings.occupation==='front')occupation+=c.frontCost[j];
    if(c.previous[i]===j)repeat++;
    const p=c.partners[j],neighbor=p>=0?owner[p]:-1;
    if(neighbor>i){
      if(c.sex[i]&&c.sex[neighbor]){
        if(c.sex[i]===c.sex[neighbor])sameSex++;else mixed++;
      }
      if(c.previousPartner[i]===neighbor)repeat+=2;
    }
  }
  if(c.settings.talkative||detailed){
    for(let a=0;a<placed.length;a++){
      const i=placed[a];if(!c.talk[i])continue;
      for(let b=0;b<a;b++){
        const k=placed[b];if(!c.talk[k])continue;
        const x=values[i],y=values[k],distance=c.partners[x]===y?3:c.near[x*m+y];
        if(distance){talkativePairs++;talk+=c.talk[i]*c.talk[k]*(distance===3?6:distance===2?3:1);}
      }
    }
  }
  if(c.settings.generalMix&&totalBoys&&totalGirls)for(let r=0;r<nr;r++)generalMix+=Math.abs(boys[r]*totalGirls-girls[r]*totalBoys);
  if(c.settings.occupation==='spread'){
    const k=placed.length;
    const imbalance=(counts:Int32Array,capacities:number[])=>capacities.reduce((v,count,i)=>v+Math.abs(counts[i]*m-count*k),0);
    // Relative occupancy of the rank and both horizontal/vertical bands.
    occupation=imbalance(rankOccupancy,c.rankCapacity)+imbalance(xOccupancy,c.xCapacity)+imbalance(yOccupancy,c.yCapacity);
  }
  const h=c.history;let historical=0,refPairs=h.refPairCount,refNeighbors=h.refNeighborCount,refDepth=0,refLateral=0,refSide=0;
  if(h.active||h.reference){
    for(let i=0;i<n;i++){
      const j=values[i];
      if(j<0){if(h.reference){refDepth+=h.refDepthMissing[i];refLateral+=h.refLateralMissing[i];}continue;}
      const partner=c.partners[j]>=0?owner[c.partners[j]]:-1;
      if(h.active){
        historical+=h.unary[i*m+j];if(partner<0)historical+=h.solo[i];
        let exposure=false;
        for(const k of placed){
          if(k===i)continue;
          const near=partner===k||c.near[j*m+values[k]]>=2;
          if(near&&c.talk[k]===2)exposure=true;
          if(k>i){if(partner===k)historical+=h.pair[i*n+k]+h.near[i*n+k];else if(near)historical+=h.near[i*n+k];}
        }
        if(exposure)historical+=h.exposure[i];
      }else{
        refDepth+=h.refDepth[i*m+j];refLateral+=h.refLateral[i*m+j];
        if(partner>=0&&h.refPairs[i]===partner){if(partner>i)refPairs--;refSide+=h.refSide[i*m+j];}
        for(const k of placed)if(k>i&&h.refNeighbors[i*n+k]&&(partner===k||c.near[j*m+values[k]]>=2))refNeighbors--;
      }
    }
  }
  const score:Score=[unplaced.length,requiredBad,requiredGap,preferredBad,preferredGap,c.settings.talkative?talk:0,refPairs,refNeighbors,refDepth,refLateral,refSide,c.settings.mixedPairs&&mixed?-mixed:0,generalMix,occupation,historical,repeat];
  return {score,report:detailed?{count:n,placed:placed.length,capacity:m,free:m-placed.length,unplaced,required,preferred,issues,talkativePairs,mixedPairs:mixed,sameSexPairs:sameSex,warnings:[...c.warnings]}:undefined};
}
export function compareScores(a:Score,b:Score):number{for(let i=0;i<a.length;i++){if(a[i]!==b[i])return a[i]<b[i]?-1:1;}return 0;}
/** Same evaluator for an automatically generated or manually edited plan. */
export function evaluatePlacement(input:PlacementInput,entries:Entry[]):{score:Score;report:Report}{
  // A manual draft can be partial, including when a room is too small.
  const c=compile({...input,allowPartial:true});const v=readEntries(c,entries);const e=evaluate(c,v,true);
  return {score:e.score,report:e.report!};
}
export function inspectPlacement(input:PlacementInput):{count:number;capacity:number;warnings:string[];proofs:Proof[]}{
  const c=compile({...input,allowPartial:true});return {count:c.students.length,capacity:c.seats.length,warnings:c.warnings,proofs:c.proofs};
}
function seeded(seed:number){
  let x=seed>>>0;
  return ()=>{x=(x+0x6D2B79F5)>>>0;let t=x;t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return ((t^(t>>>14))>>>0)/4294967296;};
}
function shuffle<T>(values:T[],random:()=>number):T[]{
  const a=[...values];for(let i=a.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;
}
function permutations(n:number,m:number,limit:number){
  const upper=Math.max(n,m),lower=Math.min(n,m);let p=1;
  for(let i=0;i<lower;i++){p*=upper-i;if(p>limit)return limit+1;}return p;
}
/**
 * Generator yields bounded batches of search work. The worker yields to its event
 * loop between batches to receive cancellation; synchronous tests use solvePlacement.
 */
export function* searchPlacement(input:PlacementInput,options:SearchOptions={}):Generator<PlacementResult,PlacementResult,void>{
  const start=performance.now(),c=compile(input),n=c.students.length,m=c.seats.length;
  const seed=(options.seed??Math.floor(Math.random()*4294967296))>>>0,random=seeded(seed);
  function limit(value:number|undefined,fallback:number,min:number,max:number){
    if(value!==undefined&&!Number.isFinite(value))fail('settings','Limite de calcul non valide.');
    return Math.max(min,Math.min(Math.floor(value??fallback),max));
  }
  const timeMs=limit(options.timeMs,4500,0,60000);
  const maxEvaluations=limit(options.maxEvaluations,50000,1,500000);
  const exactLimit=limit(options.exactLimit,60000,0,200000);
  // Cap work per yield independently of room size; a 400-table test room has
  // more pair checks than a normal class.
  const batch=Math.min(limit(options.batchSize,128,1,512),Math.max(1,Math.floor(160000/Math.max(1,Math.min(n,m)**2))));
  const unlocked=c.unlocked,free=Array.from({length:m},(_,i)=>i).filter(i=>!c.lockedSeats.has(i));
  const exactBudget=Math.min(exactLimit,maxEvaluations-1);
  const method=permutations(unlocked.length,free.length,exactBudget)<=exactBudget?'exact':'heuristic';
  let evaluations=0,feasibilityNodes=0,optimal=false,state:SearchState='searching';
  const base=c.locks.slice();
  function randomFull(){
    const a=base.slice(),available=shuffle(free,random),order=shuffle(unlocked,random);
    for(let i=0;i<Math.min(order.length,available.length);i++)a[order[i]]=available[i];
    return a;
  }
  // An immediate materially valid result is always available, even on cancellation.
  let best=randomFull(),bestScore=evaluate(c,best).score;evaluations++;
  function consider(values:number[]):Score{
    const score=evaluate(c,values).score;evaluations++;
    if(compareScores(score,bestScore)<0){best=values.slice();bestScore=score;}
    return score;
  }
  function stop(){
    if(options.shouldCancel?.()){state='cancelled';return true;}
    if(evaluations>=maxEvaluations){state='evaluationLimit';return true;}
    if(performance.now()-start>=timeMs){state='timeLimit';return true;}
    return false;
  }
  function snapshot():PlacementResult{
    const report=evaluate(c,best,true).report!;
    const proofs=bestScore[1]>0?[...c.proofs]:[];
    if(optimal&&bestScore[1]>0&&!proofs.length)proofs.push({code:'exhaustive',studentIds:[],message:'Toutes les affectations matérielles possibles ont été examinées : aucune ne satisfait tous les impératifs.'});
    return {entries:writeEntries(c,best),report,score:bestScore,feasibility:bestScore[1]===0?'satisfied':proofs.length?'provenImpossible':'notFound',proofs,optimal,state,method,evaluations,feasibilityNodes,elapsedMs:Math.round(performance.now()-start),seed};
  }
  yield snapshot();
  if(stop())return snapshot();
  if(method==='exact'){
    const working=base.slice(),used=new Uint8Array(m);
    let interrupted=false;
    const benchCount=Math.max(0,unlocked.length-free.length);
    function* visit(pos:number,bench:number):Generator<PlacementResult,void,void>{
      if(interrupted)return;
      if(pos===unlocked.length){
        if(bench!==benchCount)return;
        if(stop()){interrupted=true;return;}
        consider(working);
        if(evaluations%batch===0)yield snapshot();
        return;
      }
      const i=unlocked[pos],remaining=unlocked.length-pos;
      if(remaining>benchCount-bench){
        for(const j of free)if(!used[j]){
          used[j]=1;working[i]=j;yield* visit(pos+1,bench);used[j]=0;working[i]=-1;
          if(interrupted)return;
        }
      }
      if(bench<benchCount){working[i]=-1;yield* visit(pos+1,bench+1);}
    }
    yield* visit(0,0);
    if(!interrupted){optimal=true;state='complete';}
    return snapshot();
  }

  // Construct a good starting solution: explicit imperatives and their partners
  // first, select a seat by the very same evaluator, then improve by swaps.
  const priority=c.students.map((s,i)=>(s.placement.endsWith('_required')?5:0)+(s.solo==='required'?3:0)+c.rules.filter(r=>r.strength==='required'&&(r.a===i||r.b===i)).length*4+(s.placement.endsWith('_preferred')?2:0));

  // Feasibility-first: bounded constraint propagation and backtracking. This
  // looks only for a zero-imperative-violation witness, without trading a hard
  // constraint for a better preference. Failure here is NOT a proof.
  const requiredByStudent=c.students.map((_,i)=>c.rules.filter(r=>r.strength==='required'&&(r.a===i||r.b===i)));
  if(m>=n&&bestScore[1]>0&&!c.proofs.length){
    const working=base.slice(),owner=new Int32Array(m).fill(-1);
    base.forEach((j,i)=>{if(j>=0)owner[j]=i;});
    const zoneOk=(i:number,j:number)=>{
      const p=c.students[i].placement;return p==='first_required'?c.zone[j]==='first':p==='front_required'?c.zone[j]!=='rest':true;
    };
    function canPlace(i:number,j:number):boolean{
      if(j<0||!zoneOk(i,j)||(owner[j]>=0&&owner[j]!==i))return false;
      const p=c.partners[j],other=p>=0?owner[p]:-1;
      if(other>=0&&other!==i&&(c.students[i].solo==='required'||c.students[other].solo==='required'))return false;
      for(const rule of requiredByStudent[i]){
        const peer=rule.a===i?rule.b:rule.a,k=working[peer];
        if(k>=0){if(relationGap(c,rule,j,k)>0)return false;}
        else if(rule.kind==='pair'&&(p<0||!zoneOk(peer,p)||(owner[p]>=0&&owner[p]!==peer)))return false;
      }
      return true;
    }
    const candidateOrder=shuffle(free,random);
    // Keep a useful existing solution prefix whenever compatible.
    const domains=c.students.map((_,i)=>candidateOrder.filter(j=>zoneOk(i,j)).sort((a,b)=>Number(b===best[i])-Number(a===best[i])));
    const feasibilityDeadline=performance.now()+Math.min(timeMs*0.55,1800);
    const nodeLimit=Math.min(12000,maxEvaluations);
    let cutoff=false,found=false;
    function* feasible(remaining:number):Generator<PlacementResult,void,void>{
      if(cutoff||found)return;
      if(stop()||feasibilityNodes>=nodeLimit||performance.now()>=feasibilityDeadline){cutoff=true;return;}
      feasibilityNodes++;
      if(feasibilityNodes%16===0){yield snapshot();if(stop()){cutoff=true;return;}}
      if(remaining===0){
        // Independently confirm the witness using the full shared evaluator.
        const score=consider(working);found=score[1]===0;
        return;
      }
      let chosen=-1,domain:number[]=[];
      for(const i of unlocked)if(working[i]<0){
        const allowed=domains[i].filter(j=>canPlace(i,j));
        if(!allowed.length)return;
        if(chosen<0||allowed.length<domain.length||(allowed.length===domain.length&&priority[i]>priority[chosen])){
          chosen=i;domain=allowed;
        }
      }
      if(chosen<0)return;
      for(const j of domain){
        owner[j]=chosen;working[chosen]=j;
        yield* feasible(remaining-1);
        owner[j]=-1;working[chosen]=-1;
        if(found||cutoff)return;
      }
    }
    if(base.every((j,i)=>j<0||canPlace(i,j)))yield* feasible(unlocked.length);
    // Send the newly found feasible witness immediately to the UI/worker.
    if(found)yield snapshot();
  }
  const available=new Set(free),greedy=base.slice();
  const order=shuffle(unlocked,random).sort((a,b)=>priority[b]-priority[a]);
  for(const i of order){
    if(!available.size||stop())break;
    let chosen=-1,score:Score|undefined;
    for(const j of shuffle([...available],random)){
      greedy[i]=j;const candidate=evaluate(c,greedy).score;evaluations++;
      if(!score||compareScores(candidate,score)<0){score=candidate;chosen=j;}
      if(evaluations%batch===0){yield snapshot();if(stop())break;}
      if(stop())break;
    }
    greedy[i]=-1;
    if(chosen>=0){greedy[i]=chosen;available.delete(chosen);}
  }
  // Complete a partially built greedy candidate before it can enter the search.
  for(const i of order)if(greedy[i]<0&&available.size){const j=available.values().next().value!;greedy[i]=j;available.delete(j);}
  if(!stop())consider(greedy);
  let current=best.slice(),currentScore=bestScore;
  const requiredPartner=c.students.map((_,i)=>{
    const peers=requiredByStudent[i].filter(r=>r.kind==='pair').map(r=>r.a===i?r.b:r.a);
    return peers.length===1?peers[0]:c.history.reference?c.history.refPairs[i]:-1;
  });
  const pairDestinations=c.seats.flatMap((_,j)=>c.partners[j]>=0?[j]:[]);
  function moveTo(a:number[],i:number,j:number):boolean{
    if(a[i]===j)return true;
    if(c.locks[i]>=0||c.lockedSeats.has(j))return false;
    const owner=a.indexOf(j);
    if(owner>=0){[a[i],a[owner]]=[a[owner],a[i]];return true;}
    if(a[i]<0)return false;
    a[i]=j;return true;
  }
  const cycle=3500;
  let moves=0;
  const scales=[1,1,2,1.3,2,6,1,2,15,15,1,1,Math.max(2,n),Math.max(2,m),20,2];
  function accept(candidate:Score,temperature:number){
    for(let i=0;i<candidate.length;i++){
      const d=candidate[i]-currentScore[i];
      if(d<0)return true;
      if(d>0)return random()<Math.exp(-d/(Math.max(0.025,temperature)*scales[i]));
    }
    return true;
  }
  while(!stop()){
    if(!unlocked.length||(!m&&unlocked.length)){state='complete';break;}
    if(moves>0&&moves%cycle===0){
      current=moves%(cycle*3)===0?randomFull():best.slice();
      currentScore=consider(current);
      if(stop())break;
    }
    const candidate=current.slice(),pick=()=>unlocked[Math.floor(random()*unlocked.length)];
    const i=pick();
    const partner=requiredPartner[i];
    if(partner>=0&&pairDestinations.length&&random()<0.30){
      const target=pairDestinations[Math.floor(random()*pairDestinations.length)];
      const targetPartner=c.partners[target];
      // Move the entire required pair together, not just one of its members.
      if((c.locks[partner]<0||c.locks[partner]===targetPartner)&&moveTo(candidate,i,target)){
        if(!moveTo(candidate,partner,targetPartner))for(let k=0;k<candidate.length;k++)candidate[k]=current[k];
      }
    }else if(unlocked.length>=3&&random()<0.10){
      const j=pick(),k=pick();
      if(i!==j&&j!==k&&i!==k)[candidate[i],candidate[j],candidate[k]]=[candidate[k],candidate[i],candidate[j]];
    }else if(m&&random()<0.5){
      const destination=Math.floor(random()*m),other=candidate.indexOf(destination);
      if(!c.lockedSeats.has(destination)&&destination!==candidate[i]){
        if(other>=0){[candidate[i],candidate[other]]=[candidate[other],candidate[i]];}
        else if(candidate[i]>=0){candidate[i]=destination;}
      }
    }else if(unlocked.length>1){
      const j=pick();[candidate[i],candidate[j]]=[candidate[j],candidate[i]];
    }
    const score=consider(candidate);
    const temperature=1.5*Math.pow(0.025,(moves%cycle)/cycle);
    if(accept(score,temperature)){current=candidate;currentScore=score;}
    moves++;
    if(evaluations%batch===0)yield snapshot();
  }
  return snapshot();
}
export function solvePlacement(input:PlacementInput,options:SearchOptions={}):PlacementResult{
  const engine=searchPlacement(input,options);let step=engine.next();
  while(!step.done)step=engine.next();
  return step.value;
}
