import type {Student} from './roster.ts';
import {studentLabel} from './roster.ts';
import {type Layout,spatialSeats} from './rooms.ts';
import type {Settings,Lock} from './placement.ts';
export type PlanEntry={studentId:number;seatKey:string|null;locked:boolean};
export type PlanSummary={id:number;classId:number;groupId:number|null;roomId:number;number:number;name:string;createdAt:string;validatedAt:string|null};
export type Plan=PlanSummary&{layout:Layout;settings:Settings;entries:PlanEntry[];students:Student[];stale:boolean};
export type Draft={name:string;entries:PlanEntry[];settings:Settings};
export function draftOf(p:Plan):Draft{return {name:p.name,entries:p.entries.map(e=>({...e})),settings:{...p.settings}};}
export function locksOf(es:PlanEntry[]):Lock[]{return es.flatMap(e=>e.locked&&e.seatKey!==null?[{studentId:e.studentId,seatKey:e.seatKey}]:[]);}
export function movePupil(layout:Layout,entries:PlanEntry[],id:number,target:string|null):PlanEntry[]{
  const source=entries.find(e=>e.studentId===id);
  if(!source)throw new Error('Élève introuvable.');
  if(source.seatKey===target)return entries;
  if(source.locked)throw new Error('Déverrouille cet élève avant de le déplacer.');
  if(target!==null&&!spatialSeats(layout).some(s=>s.key===target&&!s.blocked))throw new Error('Cette place est indisponible.');
  const occupant=target!==null?entries.find(e=>e.seatKey===target):undefined;
  if(occupant?.locked)throw new Error('Cette place est verrouillée.');
  return entries.map(e=>e.studentId===id?{...e,seatKey:target}:e.studentId===occupant?.studentId?{...e,seatKey:source.seatKey}:e);
}
export type NameMode='first'|'initial'|'full'|'lastFirst';
export function pupilNames(students:Student[],mode:NameMode):Map<number,string>{
  const label=(s:Student)=>mode==='lastFirst'?s.lastName+' '+s.firstName:mode==='full'?s.firstName+' '+s.lastName:mode==='initial'?s.firstName+' '+Array.from(s.lastName)[0]+'.':s.firstName;
  const counts=new Map<string,number>(),base=students.map(s=>({s,label:label(s)}));
  for(const a of base){const k=a.label.toLocaleLowerCase('fr');counts.set(k,(counts.get(k)??0)+1);}
  const adjusted=base.map(a=>({...a,label:counts.get(a.label.toLocaleLowerCase('fr'))!>1&&mode==='first'?a.s.firstName+' '+Array.from(a.s.lastName)[0]+'.':a.label}));
  const duplicate=new Map<string,number>();
  for(const a of adjusted){const k=a.label.toLocaleLowerCase('fr');duplicate.set(k,(duplicate.get(k)??0)+1);}
  return new Map(adjusted.map(a=>[a.s.id,duplicate.get(a.label.toLocaleLowerCase('fr'))!>1?studentLabel(a.s,students):a.label]));
}
