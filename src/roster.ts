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
