import {PDFDocument,rgb} from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import fontUrl from './assets/PlanSans.ttf?inline';
import {type Scene,fontSize} from './documents';
const color=(hex:string)=>rgb(parseInt(hex.slice(1,3),16)/255,parseInt(hex.slice(3,5),16)/255,parseInt(hex.slice(5,7),16)/255);
export async function makePdf(pages:Scene[]):Promise<Uint8Array>{
  const pdf=await PDFDocument.create();pdf.registerFontkit(fontkit);
  const bytes=Uint8Array.from(atob(fontUrl.split(',')[1]),c=>c.charCodeAt(0));
  const font=await pdf.embedFont(bytes,{subset:true}),chars=new Set(font.getCharacterSet());
  for(const p of pages)for(const e of p.elements)if(e.kind==='text')for(const ch of e.value)if(!chars.has(ch.codePointAt(0)!))throw new Error('Certains caractères ne sont pas pris en charge par la police PDF. Utilise l’impression (PDF système) ou le PNG afin de préserver les noms.');
  for(const scene of pages){
    const p=pdf.addPage([scene.width,scene.height]);
    for(const e of scene.elements){
      if(e.kind==='rect')p.drawRectangle({x:e.x,y:scene.height-e.y-e.h,width:e.w,height:e.h,color:color(e.fill),borderColor:color(e.stroke),borderWidth:e.line});
      else {const s=fontSize(e,t=>font.widthOfTextAtSize(t,1));p.drawText(e.value,{x:e.x-font.widthOfTextAtSize(e.value,s)/2,y:scene.height-e.y-s*.32,size:s,font,color:color(e.fill)});}
    }
  }
  pdf.setTitle('Plan de classe');pdf.setAuthor('');pdf.setSubject('');pdf.setKeywords([]);pdf.setCreator('Plans de classe');pdf.setProducer('Plans de classe');
  return pdf.save();
}
