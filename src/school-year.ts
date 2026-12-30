export type YearOverview={year:number|null;classes:number;active:number;retired:number;groups:number;relations:number;plans:number;rooms:number};
export function validYear(year:unknown):year is number{return typeof year==='number'&&Number.isInteger(year)&&year>=1900&&year<=9998;}
export function yearLabel(year:number|null|undefined):string{return validYear(year)?year+'–'+(year+1):'Non renseignée';}
// The date is only a suggestion; never relabel existing data or delete it on a date change.
export function suggestedYear(date=new Date()):number{return date.getMonth()>=8?date.getFullYear():date.getFullYear()-1;}
export function nextYear(current:number|null,date=new Date()):number{return current===null?suggestedYear(date):Math.max(current+1,suggestedYear(date));}
