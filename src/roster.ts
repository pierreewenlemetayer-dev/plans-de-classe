export type Name = { lastName: string; firstName: string };
export type Student = Name & { id: number; classId: number; sex: string; placement: string; talk: string; solo: string; active: boolean };
export type ClassSummary = { id: number; name: string; activeCount: number };
export type Mutation<T> = { value: T; warning: string | null };
export const options = {
  sex: [['unknown','Non renseigné'],['boy','Garçon'],['girl','Fille']],
  placement: [['free','Libre'],['front_preferred','Avant souhaitable'],['front_required','Avant impératif'],['first_preferred','1er rang souhaitable'],['first_required','1er rang impératif']],
  talk: [['ordinary','Faible ou ordinaire'],['high','Important'],['very_high','Très important']],
  solo: [['free','Libre'],['preferred','Souhaitable'],['required','Impératif']],
} as const;

// CSV/TSV with escaped double quotes; preserve compound names. One column is left for manual completion.
export function parseNames(source: string, order: 'lastFirst' | 'firstLast' = 'lastFirst'): Name[] {
  const clean = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/^\n+|\n+$/g,'');
  if (!clean.trim()) return [];
  let quoted = false; let separator = '';
  for (let i=0;i<clean.length;i++) {
    const ch=clean[i];
    if(ch === '"') quoted=!quoted;
    else if(!quoted && ['\t',';',','].includes(ch)) { separator=ch; break; }
    else if(!quoted && ch==='\n') break;
  }
  if (!separator) separator='\t';
  const records: string[][] = [];
  let row: string[] = [], cell='', inQuotes=false;
  for(let i=0;i<clean.length;i++){
    const ch=clean[i];
    if(ch==='"' && (inQuotes || !cell.trim())){
      if(inQuotes && clean[i+1]==='"'){cell+='"';i++;}
      else inQuotes=!inQuotes;
    } else if(!inQuotes && ch===separator){row.push(cell.trim());cell='';}
    else if(!inQuotes && ch==='\n'){row.push(cell.trim());records.push(row);row=[];cell='';}
    else cell+=ch;
  }
  if(inQuotes) throw new Error('Une citation CSV est incomplète.');
  row.push(cell.trim());records.push(row);
  const rows=records.filter(r=>r.some(Boolean));
  if(rows.some(r=>r.length>2)) throw new Error('La liste doit contenir au plus deux colonnes : nom et prénom.');
  const header = rows[0]?.map(s=>s.toLocaleLowerCase('fr').normalize('NFD').replace(/[\u0300-\u036f]/g,''));
  if(header?.length===2 && ((header[0]==='nom'&&header[1]==='prenom')||(header[0]==='prenom'&&header[1]==='nom'))){
    order=header[0]==='nom'?'lastFirst':'firstLast';rows.shift();
  }
  return rows.map(r=> order==='lastFirst' ? {lastName:r[0]??'',firstName:r[1]??''} : {firstName:r[0]??'',lastName:r[1]??''});
}
export function validName(name: Name) { return [name.lastName,name.firstName].every(v=>v.trim().length>0 && Array.from(v.trim()).length<=200 && !/[\u0000-\u001f\u007f-\u009f]/.test(v.trim())); }

export type Group = { id: number; classId: number; name: string; memberIds: number[] };
export type RelationKind = 'avoid_pair'|'avoid_near'|'pair';
export type Strength = 'preferred'|'required';
export type Relation = { studentA: number; studentB: number; kind: RelationKind; strength: Strength };
export const relationLabels: Record<RelationKind,string> = {
  avoid_pair:'Éviter le binôme', avoid_near:'Éloigner suffisamment', pair:'Former un binôme'
};
export const strengthLabels: Record<Strength,string> = {preferred:'Souhaitable',required:'Impératif'};
export function otherStudent(r:Relation,id:number) { return r.studentA===id?r.studentB:r.studentA; }
export function relationsOf(relations:Relation[],id:number) { return relations.filter(r=>r.studentA===id||r.studentB===id); }
export function hasConflict(relations:Relation[],r:Relation) {
  return relations.some(x=>x.studentA===r.studentA&&x.studentB===r.studentB&&((r.kind==='pair'&&x.kind!=='pair')||(r.kind!=='pair'&&x.kind==='pair')));
}
// Make homonyms distinguishable without guessing or exposing the stable database identifier.
export function studentLabel(student:Student,roster:Student[]):string {
  const name=student.firstName+' '+student.lastName;
  const same=roster.filter(s=>s.firstName.toLocaleLowerCase('fr')===student.firstName.toLocaleLowerCase('fr')&&s.lastName.toLocaleLowerCase('fr')===student.lastName.toLocaleLowerCase('fr')).sort((a,b)=>a.id-b.id);
  return same.length>1 ? name+' ('+(same.findIndex(s=>s.id===student.id)+1)+')' : name;
}
