import {test,expect} from '@playwright/test';

test.beforeEach(async({page})=>{
  await page.addInitScript(()=>{window.__TAURI_INTERNALS__={invoke:async(cmd)=>{if(cmd==='read_theme')return false;throw new Error('Commande inattendue : '+cmd);}};});
  await page.goto('/');
});

test('moteur dans un vrai Web Worker : résultat, validation et erreur explicite',async({page})=>{
  const result=await page.evaluate(async()=>{
    const {makeTemplate}=await import('/src/rooms.ts');
    const {startPlacement}=await import('/src/placement-client.ts');
    const layout=makeTemplate('doubleRows',2,2);
    const students=Array.from({length:4},(_,i)=>({id:i+1,active:true,sex:'unknown',placement:i===0?'first_required':'free',talk:'ordinary',solo:'free'}));
    const input={layout,students,relations:[{studentA:1,studentB:2,kind:'pair',strength:'required'}]};
    let progress=0;
    const plan=await startPlacement(input,{seed:12,timeMs:10000},()=>progress++).result;
    let error;
    try{await startPlacement({...input,layout:makeTemplate('doubleRows',1,1)}).result;}catch(e){error={name:e.name,code:e.code};}
    return {progress,plan,error};
  });
  expect(result.progress).toBeGreaterThan(0);
  expect(result.plan.report.placed).toBe(4);
  expect(result.plan.feasibility).toBe('satisfied');
  expect(result.plan.optimal).toBe(true);
  expect(result.error).toEqual({name:'PlacementError',code:'capacity'});
});

test('annulation du worker : interface disponible et dernier meilleur plan conservé',async({page})=>{
  const result=await page.evaluate(async()=>{
    const {makeTemplate}=await import('/src/rooms.ts');
    const {startPlacement}=await import('/src/placement-client.ts');
    const {compareScores,evaluatePlacement}=await import('/src/placement.ts');
    const layout=makeTemplate('doubleRows',5,4);
    const students=Array.from({length:30},(_,i)=>({id:i+1,active:true,sex:'unknown',placement:i<8?'first_required':'free',talk:'ordinary',solo:'free'}));
    const input={layout,students,relations:[]};
    let first=null,timerRan=false;
    const job=startPlacement(input,{seed:19,timeMs:60000,maxEvaluations:500000,exactLimit:0,batchSize:32},p=>{
      if(first===null){first=p.score;setTimeout(()=>{timerRan=true;job.cancel();},0);}
    });
    const plan=await job.result;
    return {state:plan.state,timerRan,placed:plan.report.placed,distinct:new Set(plan.entries.map(e=>e.seatKey)).size,notWorse:compareScores(plan.score,first)<=0,consistent:compareScores(plan.score,evaluatePlacement(input,plan.entries).score)===0};
  });
  expect(result).toEqual({state:'cancelled',timerRan:true,placed:30,distinct:30,notWorse:true,consistent:true});
});

test('solution locale de secours si la WebView ne peut pas créer de worker',async({page})=>{
  const result=await page.evaluate(async()=>{
    const {makeTemplate}=await import('/src/rooms.ts');
    const {startPlacement}=await import('/src/placement-client.ts');
    const Original=window.Worker;
    window.Worker=class{constructor(){throw new DOMException('Worker indisponible','SecurityError');}};
    try{
      const layout=makeTemplate('doubleRows',2,2);
      const students=Array.from({length:4},(_,i)=>({id:i+1,active:true,sex:'unknown',placement:i===0?'first_required':'free',talk:'ordinary',solo:'free'}));
      const input={layout,students,relations:[]};
      const plan=await startPlacement(input,{seed:12,timeMs:10000}).result;
      let timerRan=false;
      const job=startPlacement(input,{seed:12,timeMs:10000},()=>{if(!timerRan)setTimeout(()=>{timerRan=true;job.cancel();},0);});
      const interrupted=await job.result;
      return {placed:plan.report.placed,feasibility:plan.feasibility,cancelled:interrupted.state,timerRan};
    }finally{window.Worker=Original;}
  });
  expect(result).toEqual({placed:4,feasibility:'satisfied',cancelled:'cancelled',timerRan:true});
});
