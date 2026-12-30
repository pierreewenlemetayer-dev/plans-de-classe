import {type Scene,svg} from './documents';
export async function makePng(scene:Scene):Promise<Uint8Array>{
  const img=new Image(),url=URL.createObjectURL(new Blob([svg(scene)],{type:'image/svg+xml;charset=utf-8'}));
  try{
    await new Promise<void>((resolve,reject)=>{img.onload=()=>resolve();img.onerror=()=>reject(new Error('Impossible de créer l’image.'));img.src=url;});
    const canvas=document.createElement('canvas'),scale=2400/Math.max(scene.width,scene.height);
    canvas.width=Math.round(scene.width*scale);canvas.height=Math.round(scene.height*scale);
    const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Le rendu PNG est indisponible.');
    ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0,canvas.width,canvas.height);
    const b=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(v=>v?resolve(v):reject(new Error('Le rendu PNG a échoué.')),'image/png'));
    return new Uint8Array(await b.arrayBuffer());
  }finally{URL.revokeObjectURL(url);}
}
// Print only generated pages, never the main UI. Browser native dialog remains in control.
export function printPages(pages:Scene[]){
  if(!pages.length)return;
  document.querySelectorAll('.pdc-print-root,.pdc-print-style').forEach(e=>e.remove());
  const root=document.createElement('div');root.className='pdc-print-root';
  const style=document.createElement('style');style.className='pdc-print-style';
  style.textContent='@media screen{.pdc-print-root{display:none!important}} @page{size:'+pages[0].width+'pt '+pages[0].height+'pt;margin:0} @media print{body{margin:0!important;background:white!important}body>*:not(.pdc-print-root){display:none!important}.pdc-print-root{display:block!important}.pdc-print-sheet{width:'+pages[0].width+'pt;height:'+pages[0].height+'pt;break-after:page;overflow:hidden}.pdc-print-sheet:last-child{break-after:auto}.pdc-print-sheet svg{display:block;width:100%;height:100%}}';
  for(const page of pages){const sheet=document.createElement('div');sheet.className='pdc-print-sheet';sheet.innerHTML=svg(page);root.appendChild(sheet);}
  document.head.appendChild(style);document.body.appendChild(root);
  const cleanup=()=>{root.remove();style.remove();};
  window.addEventListener('afterprint',cleanup,{once:true});
  try{window.print();}catch(e){cleanup();throw e;}
}
