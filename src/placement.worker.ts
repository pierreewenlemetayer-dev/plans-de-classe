import {searchPlacement,PlacementError,type PlacementInput,type PlacementResult,type SearchOptions} from './placement.ts';
type Start={type:'start';input:PlacementInput;options:Omit<SearchOptions,'shouldCancel'>};
type Command=Start|{type:'cancel'};
type Message={type:'progress'|'done';result:PlacementResult}|{type:'error';message:string;code?:string};
const scope=self as unknown as {onmessage:((event:MessageEvent<Command>)=>void)|null;postMessage:(message:Message)=>void};
let active=false,cancelled=false;
scope.onmessage=e=>{
  if(e.data.type==='cancel'){cancelled=true;return;}
  if(active)return;
  active=true;cancelled=false;
  const engine=searchPlacement(e.data.input,{...e.data.options,shouldCancel:()=>cancelled});
  function pump(){
    try{
      const next=engine.next();
      if(next.done){active=false;scope.postMessage({type:'done',result:next.value});return;}
      scope.postMessage({type:'progress',result:next.value});
      // Let the worker receive the cancellation message between bounded batches.
      setTimeout(pump,0);
    }catch(error){
      active=false;scope.postMessage({type:'error',message:error instanceof Error?error.message:String(error),code:error instanceof PlacementError?error.code:undefined});
    }
  }
  pump();
};
