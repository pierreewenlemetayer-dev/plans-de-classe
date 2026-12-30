import {PlacementError,searchPlacement,type PlacementInput,type PlacementResult,type SearchOptions} from './placement.ts';
type WorkerOptions=Omit<SearchOptions,'shouldCancel'>;
type Message={type:'progress'|'done';result:PlacementResult}|{type:'error';message:string;code?:PlacementError['code']};
export type PlacementJob={result:Promise<PlacementResult>;cancel:()=>void};
/** Prefer a local worker. Some older embedded webviews cannot start a module
 * worker on an application URL; in that case use the same generator in small
 * yielding batches, without changing its constraints or using a server. */
export function startPlacement(input:PlacementInput,options:WorkerOptions={},onProgress?:(result:PlacementResult)=>void):PlacementJob{
  let worker:Worker|null=null,settled=false,cancelled=false,received=false,fallbackStarted=false;
  const result=new Promise<PlacementResult>((resolve,reject)=>{
    const close=()=>{settled=true;worker?.terminate();worker=null;};
    const fallback=()=>{
      if(settled||fallbackStarted)return;
      fallbackStarted=true;worker?.terminate();worker=null;
      const engine=searchPlacement(input,{...options,batchSize:Math.min(options.batchSize??32,32),shouldCancel:()=>cancelled});
      function pump(){
        try{
          const next=engine.next();
          if(next.done){close();resolve(next.value);return;}
          onProgress?.(next.value);setTimeout(pump,0);
        }catch(e){close();reject(e);}
      }
      setTimeout(pump,0);
    };
    try{worker=new Worker(new URL('./placement.worker.ts',import.meta.url),{type:'module'});}
    catch{fallback();return;}
    worker.onmessage=(event:MessageEvent<Message>)=>{
      if(settled||fallbackStarted)return;
      const msg=event.data;
      if(msg.type==='progress'){received=true;onProgress?.(msg.result);return;}
      close();
      if(msg.type==='done')resolve(msg.result);
      else if(msg.type==='error')reject(msg.code?new PlacementError(msg.code,msg.message):new Error(msg.message));
    };
    worker.onerror=event=>{
      if(settled||fallbackStarted)return;
      if(!received){event.preventDefault();fallback();return;}
      close();reject(new Error(event.message||'Le moteur de placement a rencontré une erreur.'));
    };
    worker.onmessageerror=()=>{close();reject(new Error('Réponse de calcul illisible.'));};
    try{worker.postMessage({type:'start',input,options});}catch(error){close();reject(error);}
  });
  return {result,cancel:()=>{if(!settled){cancelled=true;worker?.postMessage({type:'cancel'});}}};
}
