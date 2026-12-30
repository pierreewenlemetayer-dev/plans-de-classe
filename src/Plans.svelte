<script lang="ts">
  import Documents from './Documents.svelte';
  import {orientation} from './documents';
  import type {DocumentSource} from './documents';
  import {invoke} from '@tauri-apps/api/core';
  import {onMount,tick} from 'svelte';
  import type {ClassSummary,Group,Relation,Mutation,Student} from './roster';
  import {options,studentLabel,relationLabels,otherStudent} from './roster';
  import {type Room,capacity,overlapIds,spatialSeats,size,seatPoint,kinds} from './rooms';
  import {type Plan,type PlanSummary,type Draft,type NameMode, draftOf,locksOf,movePupil,pupilNames} from './plans';
  import {defaultSettings,evaluatePlacement,inspectPlacement,type PlacementInput,type PlacementResult,type Settings} from './placement';
  import {startPlacement,type PlacementJob} from './placement-client';
  import {type HistoryPlan,orderedHistory,relevantHistory,previousHistory,pupilHistory,compareHistory} from './history';
  let {report,registerLeave}:{report:(message:string,error:boolean)=>void;registerLeave:(guard:(()=>boolean)|null)=>void}=$props();
  let classes=$state<ClassSummary[]>([]),rooms=$state<Room[]>([]),groups=$state<Group[]>([]),summaries=$state<PlanSummary[]>([]);
  let classId=$state(0),groupId=$state(0),roomId=$state(0);
  let plan=$state<Plan|null>(null);
  let rosterRelations=$state<Relation[]>([]);
  let classHistory=$state<HistoryPlan[]>([]),classStudents=$state<Student[]>([]);
  let referenceId=$state(0),historyOpen=$state(false),historyPupil=$state(0);
  let referenceOptions=$derived(plan?relevantHistory(classHistory.filter(p=>p.id!==plan?.id),plan.entries.map(e=>e.studentId)):[]);
  let reference=$derived(referenceOptions.find(p=>p.id===referenceId));
  let previous=$derived.by(()=>{
    if(!plan)return undefined;
    const history=classHistory.filter(p=>p.id!==plan?.id&&(!plan?.validatedAt||Date.parse(p.validatedAt)<Date.parse(plan.validatedAt)||(p.validatedAt===plan.validatedAt&&p.id<plan.id)));
    return previousHistory(history,plan.roomId,plan.entries.map(e=>e.studentId));
  });
  let comparedWith=$derived(reference??previous);
  let comparison=$derived(plan&&comparedWith?compareHistory(comparedWith,plan.roomId,plan.layout,plan.entries):null);
  let individual=$derived(historyPupil?pupilHistory(classHistory,historyPupil):null);
  let historyNames=$derived(pupilNames(classStudents,'full'));
  function historicalName(id:number|null){return id===null?'Seul':historyNames.get(id)??'Élève d’une autre classe';}
  function roomName(id:number){return rooms.find(r=>r.id===id)?.name??'Salle';}
  function groupName(id:number|null){return id===null?'Classe entière':groups.find(g=>g.id===id)?.name??'Groupe';}
  function historyLabel(p:HistoryPlan){return p.name+' · '+roomName(p.roomId)+' · '+groupName(p.groupId)+' · '+date(p.validatedAt);}
  function historyOf(p:Plan):HistoryPlan{return {id:p.id,classId:p.classId,groupId:p.groupId,roomId:p.roomId,name:p.name,validatedAt:p.validatedAt!,layout:p.layout,entries:p.entries};}


  let documents=$state<DocumentSource[]>([]);
  let documentBusy=$state(false);
  let documentTrigger:HTMLElement|null=null;
  let editor=$state<HTMLElement>();
  async function revealEditor(){await tick();editor?.scrollIntoView({block:'start',inline:'nearest'});}
  async function closeDocuments(){if(documentBusy)return;documents=[];await tick();documentTrigger?.focus();documentTrigger=null;}
  function updateDocumentBusy(value:boolean){documentBusy=value;if(!value&&error==='Attends la fin de l’export avant de quitter.'){error='';report('Données enregistrées localement',false);}}
  function documentSource(p:Plan):DocumentSource{return {plan:p,className:classes.find(c=>c.id===p.classId)?.name??'Classe',roomName:roomName(p.roomId),groupName:p.groupId===null?'':groupName(p.groupId)};}
  async function openDocuments(all=false){
    if(pending||calculating||documentBusy)return;
    documentTrigger=document.activeElement instanceof HTMLElement?document.activeElement:null;
    pending=true;error='';
    try{
      if(all){const plans=await Promise.all(classHistory.map(h=>invoke<Plan>('get_plan',{id:h.id})));documents=plans.filter(p=>p.validatedAt).map(documentSource);}
      else if(plan)documents=[documentSource(copy(plan))];
    }catch(e){error=err(e);}finally{pending=false;}
  }
  let scopeReady=$state(false),pending=$state(false),loading=$state(true),error=$state(''),notice=$state('');
  let selected=$state<number|null>(null),dragging=$state<number|null>(null);
  let undo=$state<Draft[]>([]),redo=$state<Draft[]>([]);
  let nameInput=$state('');
  let job:PlacementJob|null=null;
  let calculating=$state(false),progress=$state<PlacementResult|null>(null),lastResult=$state<PlacementResult|null>(null);
  let nameMode=$state<NameMode>('first'),display=$state<'names'|'talk'|'sex'|'placement'>('names'),zoom=$state(100),reverse=$state(false),showDetails=$state(false);
  let geometry=$derived(plan?orientation(plan.layout,reverse?'teacher':'pupil'):null);
  let activeRoom=$derived(rooms.find(r=>r.id===roomId));
  let activeClass=$derived(classes.find(c=>c.id===classId));
  let visiblePlans=$derived(summaries.filter(p=>p.classId===classId&&p.roomId===roomId&&(p.groupId??0)===groupId));
  let editable=$derived(scopeReady&&!!plan&&!plan.validatedAt&&!plan.stale&&!pending&&!calculating&&!documentBusy);
  let names=$derived(pupilNames(plan?.students??[],nameMode));
  let pupil=$derived(plan?.students.find(s=>s.id===selected));
  let selectedEntry=$derived(plan?.entries.find(e=>e.studentId===selected));
  let bench=$derived(plan?.entries.filter(e=>e.seatKey===null)??[]);
  let placed=$derived((plan?.entries.length??0)-bench.length);
  let related=$derived(rosterRelations.filter(r=>r.studentA===selected||r.studentB===selected));
  let input=$derived.by(():PlacementInput|null=>{
    if(!plan||plan.validatedAt||plan.stale||!plan.students.length)return null;
    return {layout:plan.layout,students:plan.students,relations:rosterRelations,settings:plan.settings,locks:locksOf(plan.entries),allowPartial:true};
  });
  let assessment=$derived.by(()=>{
    if(!input||!plan)return null;
    try{return evaluatePlacement(input,plan.entries).report;}catch{return null;}
  });
  const copy=<T,>(v:T):T=>JSON.parse(JSON.stringify(v));
  const err=(e:unknown)=>e instanceof Error?e.message:String(e);
  const titleOf=(id:number)=>names.get(id)??'Élève';
  function summaryOf(p:Plan):PlanSummary{const {id,classId,groupId,roomId,number,name,createdAt,validatedAt}=p;return {id,classId,groupId,roomId,number,name,createdAt,validatedAt};}
  function put(p:Plan){documents=[];plan=p;if(p.validatedAt)classHistory=orderedHistory([historyOf(p),...classHistory.filter(h=>h.id!==p.id)]);summaries=[summaryOf(p),...summaries.filter(s=>s.id!==p.id)].sort((a,b)=>b.number-a.number);nameInput=p.name;}
  function resetEditor(){documents=[];plan=null;referenceId=0;selected=null;dragging=null;undo=[];redo=[];lastResult=null;progress=null;display='names';showDetails=false;error='';notice='';}
  function leave(){if(documentBusy){error='Attends la fin de l’export avant de quitter.';report(error,true);return false;}if(pending||calculating){error='Attends la fin du calcul ou de l’enregistrement avant de quitter.';return false;}if(plan&&nameInput!==plan.name&&!window.confirm('Abandonner le nom non enregistré ?'))return false;return true;}
  onMount(()=>{
    registerLeave(leave);
    void initialize();
    return ()=>{job?.cancel();registerLeave(null);};
  });
  async function initialize(){
    try{
      [classes,rooms,summaries]=await Promise.all([invoke<ClassSummary[]>('list_classes'),invoke<Room[]>('list_rooms'),invoke<PlanSummary[]>('list_plans')]);
      classId=classes[0]?.id??0;roomId=rooms[0]?.id??0;
      if(classId)await loadClass();
    }catch(e){error=err(e);report('Impossible de lire les plans',true);}finally{loading=false;}
  }
  async function loadClass(){
    scopeReady=false;classHistory=[];classStudents=[];historyPupil=0;
    if(classId){
      [groups,rosterRelations,classHistory,classStudents]=await Promise.all([invoke<Group[]>('list_groups',{classId}),invoke<Relation[]>('list_relations',{classId}),invoke<HistoryPlan[]>('list_plan_history',{classId}),invoke<Student[]>('list_students',{classId})]);
      classHistory=orderedHistory(classHistory);
    }else{groups=[];rosterRelations=[];}
    scopeReady=true;
  }
  async function chooseClass(event:Event){
    const select=event.currentTarget as HTMLSelectElement,id=Number(select.value);
    if(!leave()){select.value=String(classId);return;}
    resetEditor();historyOpen=false;classId=id;groupId=0;pending=true;
    try{await loadClass();}catch(e){groups=[];rosterRelations=[];error=err(e);}finally{pending=false;}
  }
  function chooseScope(event:Event,kind:'group'|'room'){
    const select=event.currentTarget as HTMLSelectElement,v=Number(select.value);
    if(!leave()){select.value=String(kind==='group'?groupId:roomId);return;}
    resetEditor();if(kind==='group')groupId=v;else roomId=v;
  }
  async function mutate<T>(command:string,args:Record<string,unknown>,apply:(v:T)=>void):Promise<boolean>{
    if(pending||documentBusy)return false;pending=true;error='';notice='';report('Enregistrement en cours…',false);
    try{const response=await invoke<Mutation<T>>(command,copy(args));apply(response.value);if(response.warning)error=response.warning;report(response.warning??'Données enregistrées localement',!!response.warning);return true;}
    catch(e){error=err(e);report('Modification non enregistrée',true);return false;}finally{pending=false;}
  }
  async function open(id:number,scope?:HistoryPlan){if(!leave())return;if(scope){groupId=scope.groupId??0;roomId=scope.roomId;}resetEditor();pending=true;
    try{put(await invoke<Plan>('get_plan',{id}));void revealEditor();}catch(e){error=err(e);report('Impossible d’ouvrir le plan',true);}finally{pending=false;}
  }
  async function openHistorical(p:HistoryPlan){
    await open(p.id,p);
    historyOpen=false;
  }
  async function create(source:number|null=null){
    if(!scopeReady||!classId||!roomId||!leave())return;
    if(activeRoom&&overlapIds(activeRoom.layout).size){error='Corrige les chevauchements dans Mes salles avant de créer un plan.';return;}
    await mutate<Plan>('create_plan',{classId,groupId:groupId||null,roomId,source},p=>{resetEditor();put(p);void revealEditor();if(source)notice='Copie créée avec les élèves et les places encore disponibles ; aucun verrou reconduit.';});
  }
  async function persist(next:Draft,history:'normal'|'undo'|'redo'|'none'='normal',validate=false,acceptPartial=false){
    if(!plan||pending||plan.validatedAt||plan.stale)return false;
    const before=draftOf(plan),id=plan.id,typedName=nameInput;
    if(!validate&&JSON.stringify(before)===JSON.stringify(next))return true;
    return await mutate<Plan>('save_plan',{id,...next,validate,acceptPartial},p=>{
      if(history==='normal'){undo=[...undo,before];redo=[];}
      else if(history==='undo'){undo=undo.slice(0,-1);redo=[...redo,before];}
      else if(history==='redo'){redo=redo.slice(0,-1);undo=[...undo,before];}
      if(validate){undo=[];redo=[];selected=null;}
      put(p);if(!validate&&history==='normal'&&next.name===before.name&&typedName!==before.name)nameInput=typedName;lastResult=null;
    });
  }
  function changeEntries(entries:Plan['entries']){if(editable&&plan)void persist({...draftOf(plan),entries});}
  function move(id:number,target:string|null){
    if(!editable||!plan)return;
    try{const entries=movePupil(plan.layout,plan.entries,id,target);selected=null;dragging=null;if(entries!==plan.entries)changeEntries(entries);}
    catch(e){error=err(e);dragging=null;}
  }
  function seatClick(key:string){
    if(!editable||!plan)return;
    if(selected!==null){if(plan.entries.find(e=>e.studentId===selected)?.seatKey===key){selected=null;return;}move(selected,key);}
    else selected=plan.entries.find(e=>e.seatKey===key)?.studentId??null;
  }
  function benchClick(id:number){if(editable)selected=selected===id?null:id;}
  function startDrag(e:DragEvent,id:number){
    if(!editable||plan?.entries.find(x=>x.studentId===id)?.locked){e.preventDefault();return;}
    dragging=id;selected=id;e.dataTransfer?.setData('text/plain',String(id));if(e.dataTransfer)e.dataTransfer.effectAllowed='move';
  }
  function drop(e:DragEvent,target:string|null){e.preventDefault();if(dragging!==null)move(dragging,target);dragging=null;}
  function toggleLock(){if(!editable||!selectedEntry?.seatKey||!plan)return;changeEntries(plan.entries.map(e=>e.studentId===selected?{...e,locked:!e.locked}:e));}
  function unlockAll(){if(editable&&plan)changeEntries(plan.entries.map(e=>({...e,locked:false})));}
  function setting<K extends keyof Settings>(key:K,value:Settings[K]){if(editable&&plan)void persist({...draftOf(plan),settings:{...plan.settings,[key]:value}});}
  function historyStep(isRedo:boolean){const next=(isRedo?redo:undo).at(-1);if(editable&&next){selected=null;void persist(copy(next),isRedo?'redo':'undo');}}
  function keys(e:KeyboardEvent){
    if(e.key==='Escape'){selected=null;dragging=null;return;}
    if((e.ctrlKey||e.metaKey)&&!e.altKey&&e.key.toLowerCase()==='z'&&!(e.target as HTMLElement)?.closest('input,textarea,select')){e.preventDefault();historyStep(e.shiftKey);}
  }
  async function generate(){
    if(!editable||!plan||!input)return;
    if(!plan.students.length){error='Aucun élève à placer.';return;}
    let prepared:PlacementInput;
    try{
      prepared=copy(input);const inspection=inspectPlacement(prepared);
      if(inspection.capacity<inspection.count&&!window.confirm(inspection.count+' élèves pour '+inspection.capacity+' places. Générer un plan partiel ?'))return;
      prepared.previousProposal=copy(plan.entries);
      prepared.history={roomId:plan.roomId,plans:copy(referenceOptions),...(reference?{referenceId:reference.id}:{})};
    }catch(e){error=err(e);return;}
    calculating=true;progress=null;error='';notice='';selected=null;
    try{
      job=startPlacement(prepared,{},r=>progress=r);
      const result=await job.result;job=null;
      const entries=result.entries.map(e=>({...e,locked:prepared.locks?.some(l=>l.studentId===e.studentId)??false}));
      if(await persist({...draftOf(plan),entries})){lastResult=result;notice=result.state==='cancelled'?'Calcul interrompu : meilleure proposition obtenue conservée.':'Proposition enregistrée.';}
    }catch(e){error=err(e);report('Calcul non terminé',true);}finally{job=null;calculating=false;progress=null;}
  }
  async function validate(){
    if(!editable||!plan||!assessment)return;
    const bad=assessment.required.violated+assessment.required.unassessed;
    if((bad||bench.length)&&!window.confirm((bad?bad+' impératif(s) non satisfait(s) ou non évaluable(s).\n':'')+(bench.length?'Élèves à placer : '+bench.map(e=>titleOf(e.studentId)).join(', ')+'.\n':'')+'Valider malgré ces écarts ?'))return;
    const next=draftOf(plan);if(!nameInput.trim()){error='Indique un nom de plan.';return;}next.name=nameInput.trim();if(await persist(next,'none',true,bench.length>0))notice='Plan validé. Il reste consultable sans modification.';
  }
  async function refresh(){if(!plan||pending||!window.confirm('Actualiser avec la salle et les élèves actuels ? Les places devenues indisponibles seront libérées et les nouveaux élèves ajoutés au banc.'))return;await mutate<Plan>('refresh_plan',{id:plan.id},p=>{put(p);undo=[];redo=[];lastResult=null;selected=null;});}
  async function remove(){if(!plan||pending||calculating||documentBusy||!window.confirm('Supprimer le plan « '+plan.name+' » ? Cette action ne supprime aucun élève ni aucune salle.'))return;const id=plan.id;await mutate<null>('delete_plan',{id},()=>{summaries=summaries.filter(s=>s.id!==id);classHistory=classHistory.filter(h=>h.id!==id);resetEditor();});}
  function rename(){if(editable&&plan&&nameInput.trim()&&nameInput!==plan.name)void persist({...draftOf(plan),name:nameInput.trim()});}
  function detail(s:Student|undefined){
    if(!s||display==='names')return '';
    if(display==='talk')return s.talk==='very_high'?'B++':s.talk==='high'?'B+':'—';
    if(display==='sex')return s.sex==='boy'?'G':s.sex==='girl'?'F':'–';
    return [s.placement.startsWith('first')?'1er':s.placement.startsWith('front')?'Av.':'',s.placement.endsWith('required')?'!':'',s.solo!=='free'?'Seul'+(s.solo==='required'?'!':''):''].filter(Boolean).join(' ');
  }
  function relat(id:number){const rs=related.filter(r=>otherStudent(r,selected??0)===id);return rs.some(r=>r.kind!=='pair')?'−':rs.some(r=>r.kind==='pair')?'+':'';}
  function date(value:string){return new Date(value).toLocaleDateString('fr-FR');}
</script>
<svelte:window onkeydown={keys}/>
{#if loading}<p>Chargement des plans…</p>
{:else}
  <section class="chooser">
    <label>Classe <select aria-label="Classe" value={classId} disabled={pending||calculating||documentBusy} onchange={chooseClass}>{#each classes as c}<option value={c.id}>{c.name}</option>{/each}</select></label>
    <label>Groupe <select aria-label="Groupe" value={groupId} disabled={pending||calculating||documentBusy||!classId} onchange={e=>chooseScope(e,'group')}><option value={0}>Classe entière</option>{#each groups as g}<option value={g.id}>{g.name}</option>{/each}</select></label>
    <label>Salle <select aria-label="Salle" value={roomId} disabled={pending||calculating||documentBusy} onchange={e=>chooseScope(e,'room')}>{#each rooms as r}<option value={r.id}>{r.name}</option>{/each}</select></label>
    <button class="primary" disabled={!scopeReady||!classId||!roomId||pending||calculating||documentBusy} onclick={()=>create()}>Nouveau plan</button>
    <button disabled={!scopeReady||pending||calculating||documentBusy} aria-expanded={historyOpen} onclick={()=>historyOpen=!historyOpen}>{historyOpen?'Masquer l’historique':'Historique'}</button>
  </section>
  {#if !classes.length||!rooms.length}<p class="message">Crée d’abord une classe avec ses élèves et une salle depuis l’accueil.</p>{:else}
  <div class="plan-list" aria-label="Plans de la classe et de la salle">
    {#each visiblePlans as p (p.id)}<button class={{chosen:plan?.id===p.id}} disabled={pending||calculating||documentBusy} aria-pressed={plan?.id===p.id} onclick={()=>open(p.id)}><strong>{p.name}</strong> <span>{p.validatedAt?'Validé · '+date(p.validatedAt):'Brouillon'}</span></button>{:else}<span>Aucun plan pour cette classe, ce groupe et cette salle.</span>{/each}
  </div>{/if}
  {#if historyOpen}
    <section class="history-panel" aria-label="Historique de la classe">
      <h2>Historique · {activeClass?.name??''}</h2>
      <button disabled={pending||calculating||documentBusy||!classHistory.length} onclick={()=>openDocuments(true)}>Imprimer plusieurs plans</button>
      <label>Élève <select aria-label="Élève de l’historique" bind:value={historyPupil}><option value={0}>Tous les plans validés</option>{#each classStudents as student (student.id)}<option value={student.id}>{historicalName(student.id)}{student.active?'':' (retiré)'}</option>{/each}</select></label>
      {#if individual}
        <p>{individual.rows.length} plan(s) · {individual.placed} placement(s) · {individual.distinctSeats} place(s) distincte(s) · {individual.distinctPartners} binôme(s) distinct(s)</p>
        <div class="history-scroll"><table><thead><tr><th>Date</th><th>Plan</th><th>Rang / zone</th><th>Binôme</th></tr></thead><tbody>
          {#each individual.rows as row (row.plan.id)}
            <tr><td>{date(row.plan.validatedAt)}</td><td><button disabled={pending||calculating||documentBusy} onclick={()=>openHistorical(row.plan)}>{historyLabel(row.plan)}</button></td><td>{row.observation.position?((row.observation.position.seat.rank?'Rang '+row.observation.position.seat.rank:'Rang non défini')+(row.observation.position.zone==='first'?' · Premier rang':row.observation.position.zone==='front'?' · Avant':row.observation.position.zone==='rest'?' · Reste':'')):'Non placé'}</td><td>{row.observation.position?historicalName(row.observation.partnerId):'—'}</td></tr>
          {:else}<tr><td colspan="4">Aucun plan validé pour cet élève.</td></tr>{/each}
        </tbody></table></div>
      {:else}
        <div class="history-scroll"><table><thead><tr><th>Date</th><th>Groupe</th><th>Salle</th><th>Plan</th><th>Placés</th></tr></thead><tbody>
          {#each classHistory as h (h.id)}<tr><td>{date(h.validatedAt)}</td><td>{groupName(h.groupId)}</td><td>{roomName(h.roomId)}</td><td><button disabled={pending||calculating||documentBusy} onclick={()=>openHistorical(h)}>{h.name}</button></td><td>{h.entries.filter(e=>e.seatKey!==null).length}/{h.entries.length}</td></tr>
          {:else}<tr><td colspan="5">Aucun plan validé pour cette classe.</td></tr>{/each}
        </tbody></table></div>
      {/if}
    </section>
  {/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  {#if notice}<p class="notice" role="status">{notice}</p>{/if}
  {#if documents.length}<Documents sources={documents} close={closeDocuments} onBusyChange={updateDocumentBusy}/>{/if}
  {#if plan}
    <section class="workspace" bind:this={editor}>
      <div class="toolbar">
        {#if plan.validatedAt}<h2>{plan.name} · Validé</h2>{:else}<form onsubmit={e=>{e.preventDefault();rename();}}><input aria-label="Nom du plan" maxlength="200" bind:value={nameInput} disabled={!editable}/><button disabled={!editable||!nameInput.trim()||nameInput===plan.name}>Renommer</button></form>{/if}
        <div class="tools">
          <button disabled={pending||calculating||documentBusy} onclick={()=>openDocuments()}>Imprimer / exporter / projeter</button>
          <button disabled={pending||calculating||documentBusy} onclick={()=>create(plan!.id)}>Dupliquer</button>
          <button disabled={pending||calculating||documentBusy} onclick={remove}>Supprimer</button>
          {#if !plan.validatedAt}
            <button disabled={!editable||!undo.length} onclick={()=>historyStep(false)}>↶ Annuler</button><button disabled={!editable||!redo.length} onclick={()=>historyStep(true)}>↷ Rétablir</button>
            {#if calculating}<button onclick={()=>job?.cancel()}>Interrompre le calcul</button>{:else}<button class="primary" disabled={!editable||!input} onclick={generate}>{placed?'Nouvelle proposition':'Générer le plan'}</button>{/if}
            <button class="validate" disabled={!editable||!assessment} onclick={validate}>Valider le plan</button>
          {/if}
        </div>
      </div>
      {#if !plan.validatedAt&&referenceOptions.length}
        <div class="reference"><label>Mode de génération <select aria-label="Mode de génération" value={referenceId} disabled={!editable} onchange={e=>{referenceId=Number(e.currentTarget.value);lastResult=null;}}><option value={0}>Standard</option>{#each referenceOptions as h (h.id)}<option value={h.id}>S’inspirer de {historyLabel(h)}</option>{/each}</select></label>
          {#if reference}<span>Renouvellement suspendu pour cette génération.</span>{/if}
        </div>
      {/if}
      {#if plan.stale}<p class="message">La configuration de la salle ou la liste des élèves a changé depuis ce brouillon. <button disabled={pending} onclick={refresh}>Actualiser le brouillon</button></p>{/if}
      {#if calculating}<p role="status" class="message">Calcul en cours… Cela peut prendre quelques secondes. {#if progress}Meilleure proposition : {progress.report.placed} élèves placés, {progress.report.required.violated+progress.report.required.unassessed} impératif(s) restant à satisfaire.{/if}</p>{/if}
      <div class="summary"><strong>{placed} / {plan.entries.length} élèves placés</strong><span>{capacity(plan.layout)-placed} places libres</span>
        {#if assessment}<span class={{bad:assessment.required.violated+assessment.required.unassessed>0}}>{assessment.required.violated+assessment.required.unassessed===0?'✓ Tous les impératifs respectés':assessment.required.violated+' impératif(s) non satisfait(s) · '+assessment.required.unassessed+' non évaluable(s)'}</span><button onclick={()=>showDetails=!showDetails}>{showDetails?'Masquer le bilan':'Voir le bilan'}</button>{/if}
      </div>
      {#if lastResult?.feasibility==='provenImpossible'}<p class="message">Impossibilité démontrée : {lastResult.proofs.map(p=>p.message).join(' ')}</p>{:else if lastResult?.feasibility==='notFound'}<p class="message">Aucun plan satisfaisant tous les impératifs n’a été trouvé dans le temps de calcul. Une autre solution peut exister.</p>{/if}
      {#if comparison&&comparedWith&&comparison.common>0}
        <div class="history-comparison"><strong>{reference?'Ressemblance':'Comparaison'} · {historyLabel(comparedWith)}</strong>
          <span>{comparison.common} élève(s) comparables</span>
          {#if comparison.places!==null}<span>{reference?comparison.places:comparison.common-comparison.places}/{comparison.common} places {reference?'conservées':'changées'}</span>{/if}
          {#if comparison.knownPairs}<span>{reference?comparison.pairs:comparison.knownPairs-comparison.pairs}/{comparison.knownPairs} binômes {reference?'conservés':'renouvelés'}</span>{/if}
          {#if comparison.knownNeighbors}<span>{reference?comparison.neighbors:comparison.knownNeighbors-comparison.neighbors}/{comparison.knownNeighbors} voisinages {reference?'conservés':'changés'}</span>{/if}
          {#if comparison.knownZones}<span>{reference?comparison.zones:comparison.knownZones-comparison.zones}/{comparison.knownZones} zones {reference?'conservées':'changées'}</span>{/if}
        </div>
      {/if}
      {#if showDetails&&assessment}
        <div class="details"><p>Impératifs : {assessment.required.satisfied}/{assessment.required.total} respectés · Souhaits : {assessment.preferred.satisfied}/{assessment.preferred.total} respectés.</p>
          {#each assessment.issues as issue}<p class={{bad:issue.strength==='required'}}><strong>{issue.strength==='required'?'Impératif':'Souhait'} · {issue.studentIds.map(titleOf).join(' et ')}</strong> : {issue.reason}</p>{/each}
          {#each assessment.warnings as w}<p>{w}</p>{/each}
        </div>
      {/if}
      <div class="work-grid">
        <div class="room-view">
          <div class="view-tools">
            <label>Noms <select bind:value={nameMode}><option value="first">Prénom</option><option value="initial">Prénom + initiale</option><option value="full">Prénom + nom</option><option value="lastFirst">Nom + prénom</option></select></label>
            {#if !plan.validatedAt}<label>Affichage <select bind:value={display}><option value="names">Noms seuls</option><option value="talk">Bavardage</option><option value="sex">Garçons / filles</option><option value="placement">Placement</option></select></label>{/if}
            <label>Vue <select aria-label="Vue du plan" value={reverse?'teacher':'pupil'} onchange={e=>reverse=e.currentTarget.value==='teacher'}><option value="pupil">Élèves</option><option value="teacher">Professeur</option></select></label>
            <label>Zoom <input type="range" min="60" max="160" step="10" bind:value={zoom}/><span>{zoom} %</span></label>
          </div>
          <div class="canvas-scroll">
            <div class="canvas" role="group" aria-label="Plan de classe" style:width={zoom+'%'} style:aspect-ratio={geometry!.width+'/'+geometry!.height} style:min-width={(geometry!.width*16*zoom/100)+'px'}>
              {#each plan.layout.items as item (item.id)}
                {const [w,h]=$derived(size(item.kind,item.rotation))}
                {const [aX,aY]=$derived(geometry!.point(item.x,item.y))}
                {const [bX,bY]=$derived(geometry!.point(item.x+w,item.y+h))}
                <div class={'furniture '+item.kind} style:left={Math.min(aX,bX)/geometry!.width*100+'%'} style:top={Math.min(aY,bY)/geometry!.height*100+'%'} style:width={Math.abs(bX-aX)/geometry!.width*100+'%'} style:height={Math.abs(bY-aY)/geometry!.height*100+'%'} title={kinds[item.kind]}>{#if !item.seats.length}{item.kind==='board'?'Tableau':item.kind==='desk'?'Bureau':''}{/if}</div>
                {#each item.seats as seat,index}
                  {const key=$derived(item.id+':'+index)}
                  {const entry=$derived(plan.entries.find(e=>e.seatKey===key))}
                  {const student=$derived(plan.students.find(s=>s.id===entry?.studentId))}
                  {const [x,y]=$derived(seatPoint(item,index))}
                  {const [displayX,displayY]=$derived(geometry!.point(x,y))}
                  <button class={['seat',{blocked:seat.blocked,occupied:!!entry,selected:entry&&selected===entry.studentId,locked:entry?.locked,separate:entry&&relat(entry.studentId)==='−',pair:entry&&relat(entry.studentId)==='+'}]}
                    style:left={displayX/geometry!.width*100+'%'} style:top={displayY/geometry!.height*100+'%'} style:width={2/geometry!.width*100+'%'} style:height={2/geometry!.height*100+'%'}
                    aria-label={seat.blocked?'Place bloquée '+key:entry?studentLabel(student!,plan.students)+(entry.locked?' (verrouillé)':''):'Place libre '+key} title={entry?studentLabel(student!,plan.students):seat.blocked?'Place bloquée':'Place libre'}
                    disabled={seat.blocked||!editable} draggable={editable&&!!entry&&!entry.locked} onclick={()=>seatClick(key)} ondragstart={e=>entry&&startDrag(e,entry.studentId)} ondragend={()=>dragging=null} ondragover={e=>{if(editable&&!seat.blocked)e.preventDefault();}} ondrop={e=>drop(e,key)}>
                    {#if entry}<span class="pupil-name">{titleOf(entry.studentId)}</span>{#if entry.locked||detail(student)||relat(entry.studentId)}<small>{entry.locked?'🔒 ':''}{detail(student)} {relat(entry.studentId)}</small>{/if}{:else if seat.blocked}×{:else}<span class="empty-dot">·</span>{/if}
                  </button>
                {/each}
              {/each}
            </div>
          </div>
        </div>
        <aside>
          <h3>Élèves à placer <span>({bench.length})</span></h3>
          <button class="bench-drop" disabled={!editable} onclick={()=>{if(selected!==null)move(selected,null);}} ondragover={e=>{if(editable)e.preventDefault();}} ondrop={e=>drop(e,null)}>Déposer sur le banc</button>
          <div class="bench">
            {#each bench as e (e.studentId)}<button disabled={!editable} class={{chosen:selected===e.studentId}} draggable={editable} onclick={()=>benchClick(e.studentId)} ondragstart={ev=>startDrag(ev,e.studentId)} ondragend={()=>dragging=null}>{titleOf(e.studentId)}</button>{:else}<span>Aucun</span>{/each}
          </div>
          {#if !plan.validatedAt}
            <div class="selection">
              {#if pupil}<strong>{studentLabel(pupil,plan.students)}</strong><p>{options.placement.find(o=>o[0]===pupil?.placement)?.[1]} · {options.talk.find(o=>o[0]===pupil?.talk)?.[1]}</p>
                <button disabled={!editable||!selectedEntry?.seatKey} onclick={toggleLock}>{selectedEntry?.locked?'Déverrouiller':'Verrouiller'}</button>
                {#each related as r}<p>{relationLabels[r.kind]} : {titleOf(otherStudent(r,pupil.id))} ({r.strength==='required'?'impératif':'souhaitable'})</p>{/each}
              {:else}<p>Sélectionne un élève puis une place, ou fais glisser sa carte. Échap annule la sélection.</p>{/if}
              <button disabled={!editable||!plan.entries.some(e=>e.locked)} onclick={unlockAll}>Tout déverrouiller</button>
            </div>
            <details><summary>Paramètres de génération</summary>
              <label>Occupation <select value={plan.settings.occupation} disabled={!editable} onchange={e=>setting('occupation',e.currentTarget.value as Settings['occupation'])}><option value="spread">Utiliser tout l’espace</option><option value="front">Privilégier l’avant</option></select></label>
              <label><input type="checkbox" checked={plan.settings.talkative} disabled={!editable} onchange={e=>setting('talkative',e.currentTarget.checked)}/> Répartir les bavards</label>
              <label><input type="checkbox" checked={plan.settings.mixedPairs} disabled={!editable} onchange={e=>setting('mixedPairs',e.currentTarget.checked)}/> Favoriser les binômes mixtes</label>
              <label><input type="checkbox" checked={plan.settings.generalMix} disabled={!editable} onchange={e=>setting('generalMix',e.currentTarget.checked)}/> Mixité générale</label>
              {#if referenceOptions.length}<label><input type="checkbox" checked={plan.settings.renewal??true} disabled={!editable||!!reference} onchange={e=>setting('renewal',e.currentTarget.checked)}/> Renouveler les placements et favoriser l’équité</label>{/if}
              <button disabled={!editable} onclick={()=>plan&&persist({...draftOf(plan),settings:{...defaultSettings}})}>Réinitialiser</button>
            </details>
          {/if}
        </aside>
      </div>
    </section>
  {:else if activeClass&&activeRoom}<p class="message">Choisis un plan existant ou crée un nouveau plan pour {activeClass.name} — {activeRoom.name}.</p>{/if}
{/if}
<style>
  button,input,select{min-width:0;max-width:100%;font:inherit;color:inherit;border:1px solid var(--line);border-radius:7px;background:var(--surface);padding:7px 10px}button{cursor:pointer}button:disabled{opacity:.55;cursor:default}button:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
  .primary,.chosen{background:var(--accent);color:var(--bg);border-color:var(--accent)}.validate{background:#386b56;color:white;border-color:#386b56}
  .chooser{display:flex;align-items:end;gap:12px;flex-wrap:wrap;margin:15px 0}.chooser label{display:grid;gap:4px;flex:1 1 120px;min-width:120px;max-width:100%}.chooser select{width:100%;min-width:0;text-overflow:ellipsis}.history-panel label{display:inline-flex;align-items:center;gap:5px;max-width:100%;min-width:0}.history-panel select{min-width:0;max-width:100%;text-overflow:ellipsis}.plan-list button{max-width:100%;overflow-wrap:anywhere}.plan-list{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:12px}.plan-list button{display:grid;text-align:left;gap:2px;min-width:100px}.plan-list span{font-size:12px}
  .history-panel{padding:14px;border:1px solid var(--line);border-radius:10px;background:var(--surface);margin-bottom:12px}.history-panel h2{margin:0 0 8px;font-size:17px}.history-panel p{font-size:13px;margin:8px 0}.history-scroll{max-height:290px;overflow:auto;margin-top:8px}.history-scroll table{border-collapse:collapse;width:100%;font-size:13px;text-align:left}.history-scroll th,.history-scroll td{padding:6px;border-bottom:1px solid var(--line)}.history-scroll button{padding:4px 7px;text-align:left}.reference,.history-comparison{display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:8px 12px;border-bottom:1px solid var(--line);font-size:13px}.reference label{display:flex;flex-wrap:wrap;align-items:center;gap:6px}.reference select{max-width:min(100%,520px)}.reference span,.history-comparison span{color:var(--muted)}.history-comparison strong{width:100%;font-size:12px}
  .workspace{border:1px solid var(--line);border-radius:12px;background:var(--surface);overflow:hidden}.toolbar,.summary,.view-tools{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid var(--line)}.toolbar{justify-content:space-between}.toolbar form,.tools{display:flex;flex-wrap:wrap;gap:5px}.toolbar input{width:115px}.toolbar h2{margin:0;font-size:17px;overflow-wrap:anywhere;min-width:0;max-width:100%}.tools{min-width:0;max-width:100%}.message,.error,.notice,.details p,.selection p,.selection strong,.history-panel h2,.history-scroll td,.bench button{overflow-wrap:anywhere}.history-scroll td{max-width:260px}.summary{font-size:13px}.summary strong{font-size:15px}.summary button{margin-left:auto}.message,.error,.notice{padding:10px 13px;border:1px solid var(--line);border-radius:8px;margin:8px;background:var(--soft)}.error,.bad{color:var(--danger-text)}.notice{font-size:13px}.details{padding:8px 14px;max-height:200px;overflow:auto}.details p{margin:5px 0;font-size:13px}
  .work-grid{display:grid;grid-template-columns:minmax(0,1fr) 240px;min-height:320px}.room-view{min-width:0}.view-tools{gap:7px;font-size:12px}.view-tools label{display:flex;align-items:center;gap:5px}.view-tools select{padding:4px}.view-tools input{max-width:70px;padding:0}
  .canvas-scroll{overflow:auto;max-height:68vh;padding:14px;background:var(--bg)}.canvas{position:relative;max-width:none;min-height:100px;background:var(--surface);border:1px solid var(--line);border-radius:6px;isolation:isolate}.furniture{position:absolute;background:var(--soft);border:1px solid var(--line);border-radius:3px;display:grid;place-items:center;overflow:hidden;font-size:11px;pointer-events:none}.furniture.board{background:var(--accent);color:var(--bg)}.furniture.desk{background:var(--soft)}.furniture.obstacle{background:var(--muted)}
  .seat{position:absolute;transform:translate(-50%,-50%);display:flex;flex-direction:column;justify-content:center;align-items:center;gap:0;min-width:0;padding:2px 1px;border-radius:4px;font-size:clamp(9px,1.05vw,14px);line-height:1.13;overflow:hidden;background:transparent;border:1px dashed var(--line);z-index:1}.seat:disabled:not(.blocked){opacity:1}.seat.occupied{background:var(--surface);border:1px solid var(--accent);box-shadow:0 1px 2px #0001}.seat.selected{outline:3px solid #3884dd;z-index:2}.seat.separate{border:2px solid #b84236}.seat.pair{border:2px solid #378261}.seat.locked{border-style:double;border-width:3px}.seat.blocked{background:var(--soft);color:var(--muted)}.pupil-name{max-width:100%;overflow:hidden;overflow-wrap:anywhere;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;line-clamp:2;white-space:normal;font-weight:600}.seat{container-type:inline-size}.pupil-name{font-size:clamp(9px,29cqw,14px)}.seat small{font-size:9px;white-space:nowrap;line-height:1.1}.empty-dot{font-size:14px;color:var(--muted)}
  aside{border-left:1px solid var(--line);padding:12px;display:flex;flex-direction:column;gap:8px;min-width:0}aside h3{margin:0;font-size:15px}aside h3 span{color:var(--muted)}.bench-drop{border-style:dashed;font-size:12px}.bench{display:flex;flex-wrap:wrap;max-height:160px;overflow:auto;gap:5px;font-size:12px}.bench button{padding:4px 7px;max-width:100%;white-space:normal}.selection,details{border-top:1px solid var(--line);padding-top:10px;font-size:12px}.selection p{margin:5px 0}.selection button{margin:4px 0}details summary{cursor:pointer;font-weight:600}details label{display:flex;gap:5px;align-items:center;margin:8px 0;flex-wrap:wrap}details select{max-width:100%;padding:4px}:global(.dark) .bad,:global(.dark) .error{color:#ffc0b7}
  @media(max-width:850px){.toolbar,.summary,.view-tools{padding:7px 9px}.toolbar button,.chooser button{font-size:13px;padding:6px 8px}.work-grid{grid-template-columns:minmax(0,1fr) 190px}.canvas-scroll{padding:7px}.chooser{gap:6px}}@media(max-width:620px){.work-grid{grid-template-columns:1fr}aside{border-left:0;border-top:1px solid var(--line)}}
</style>
