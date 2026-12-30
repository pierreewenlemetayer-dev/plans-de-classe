import {PlacementError,type PlacementInput,type PlacementResult,type SearchOptions} from './placement.ts';
type WorkerOptions=Omit<SearchOptions,'shouldCancel'>;
type Message={type:'progress'|'done';result:PlacementResult}|{type:'error';message:string;code?:PlacementError['code']};
export type PlacementJob={result:Promise<PlacementResult>;cancel:()=>void};
/** Run entirely in a local Web Worker so the desktop interface stays responsive. */
export function startPlacement(input:PlacementInput,options:WorkerOptions={},onProgress?:(result:PlacementResult)=>void):PlacementJob{
  const worker=new Worker(new URL('./placement.worker.ts',import.meta.url),{type:'module'});
  let settled=false;
  const result=new Promise<PlacementResult>((resolve,reject)=>{
    const close=()=>{settled=true;worker.terminate();};
    worker.onmessage=(event:MessageEvent<Message>)=>{
      const msg=event.data;
      if(msg.type==='progress'){onProgress?.(msg.result);return;}
      close();
      if(msg.type==='done')resolve(msg.result);
      else if(msg.type==='error')reject(msg.code?new PlacementError(msg.code,msg.message):new Error(msg.message));
    };
    worker.onerror=event=>{close();reject(new Error(event.message||'Le moteur de placement a rencontré une erreur.'));};
    worker.onmessageerror=()=>{close();reject(new Error('Réponse de calcul illisible.'));};
    try{worker.postMessage({type:'start',input,options});}catch(error){close();reject(error);}
  });
  return {result,cancel:()=>{if(!settled)worker.postMessage({type:'cancel'});}};
}
