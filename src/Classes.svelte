<script lang="ts">
  import { invoke } from '@tauri-apps/api/core';
  import { onMount, tick } from 'svelte';
  import { options, parseNames, validName, type ClassSummary, type Student, type Name, type Mutation, type Group, type Relation, type RelationKind, type Strength, relationLabels, strengthLabels, otherStudent, relationsOf, hasConflict, studentLabel } from './roster';
  let { report, registerLeave } : { report: (message: string, error: boolean) => void; registerLeave: (guard: (()=>boolean)|null)=>void } = $props();
  let classes = $state<ClassSummary[]>([]);
  let classId = $state<number | null>(null);
  let roster = $state<Student[]>([]);
  let groups = $state<Group[]>([]);
  let relations = $state<Relation[]>([]);
  let view = $state<'students'|'groups'>('students');
  let groupFilter = $state<number | null>(null);
  let groupDraft = $state(false);
  let groupId = $state<number|null>(null);
  let groupName = $state('');
  let memberIds = $state<number[]>([]);
  let profileId = $state<number|null>(null);
  let profileHeading = $state<HTMLHeadingElement>();
  let profile = $derived(roster.find(s=>s.id===profileId));
  let relationPeer = $state<number|null>(null);
  let relationKind = $state<RelationKind>('avoid_pair');
  let relationStrength = $state<Strength>('preferred');
  let existingRelation = $derived(profileId!==null&&relationPeer!==null&&relations.some(r=>r.studentA===Math.min(profileId!,relationPeer!)&&r.studentB===Math.max(profileId!,relationPeer!)&&r.kind===relationKind));
  let profileRelations = $derived(profileId===null?[]:relationsOf(relations,profileId).map(r=>({r,peer:roster.find(s=>s.id===otherStudent(r,profileId??-1))})));
  let relationCount = $derived(new Map(roster.map(s=>[s.id,relationsOf(relations,s.id).length])));
  let groupMembers = $derived(groupFilter===null?null:groups.find(g=>g.id===groupFilter)?.memberIds??[]);
  let pending = $state(0);
  let loading = $state(true);
  let message = $state('');
  let notice = $state('');
  let lifecycle = $state<'transfer'|'deleteStudent'|'deleteClass'|null>(null);
  let transferDestination = $state<number|null>(null);
  let acknowledged = $state(false);
  let creating = $state(false);
  let className = $state('');
  let renaming = $state(false);
  let adding = $state(false);
  let lastName = $state('');
  let firstName = $state('');
  let importing = $state(false);
  let paste = $state('');
  let order = $state<'lastFirst'|'firstLast'>('lastFirst');
  let preview = $state<Name[]>([]);
  let importError = $state('');
  let search = $state('');
  let showRetired = $state(false);
  type Sort = 'lastName'|'firstName'|'sex'|'placement'|'talk'|'solo';
  let sort = $state<Sort>('lastName');
  let descending = $state(false);
  let selected = $derived(classes.find(c => c.id === classId));
  let retiredCount = $derived(roster.filter(s=>!s.active).length);
  let collator = new Intl.Collator('fr', {sensitivity:'base',numeric:true});
  const normalize = (s:string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('fr');
  let visible = $derived(roster.filter(s => (groupMembers===null||groupMembers.includes(s.id)) && (showRetired || s.active) && normalize(s.lastName+' '+s.firstName+' '+s.firstName+' '+s.lastName).includes(normalize(search.trim()))).sort((a,b)=>{
    let comparison: number;
    if(sort==='lastName'||sort==='firstName') comparison=collator.compare(a[sort],b[sort]);
    else comparison=options[sort].findIndex(x=>x[0]===a[sort])-options[sort].findIndex(x=>x[0]===b[sort]);
    return (descending?-comparison:comparison)||collator.compare(a.lastName,b.lastName)||collator.compare(a.firstName,b.firstName)||a.id-b.id;
  }));
  function errorText(e:unknown) { return e instanceof Error ? e.message : String(e); }
  async function refreshClasses() {
    classes = (await invoke<ClassSummary[]>('list_classes')).sort((a,b)=>collator.compare(a.name,b.name));
  }
  async function refreshRoster(id:number) {
    const [rows, loadedGroups, loadedRelations] = await Promise.all([
      invoke<Student[]>('list_students',{classId:id}),
      invoke<Group[]>('list_groups',{classId:id}),
      invoke<Relation[]>('list_relations',{classId:id})
    ]);
    if(classId===id) {roster=rows;groups=loadedGroups;relations=loadedRelations;}
  }
  onMount(()=>{
    registerLeave(()=>{
      if(pending>0){message='Attends la fin de l’enregistrement avant de quitter cette rubrique.';return false;}
      return !hasDraft()||window.confirm('Abandonner la saisie non validée ?');
    });
    return ()=>registerLeave(null);
  });
  onMount(async()=>{
    try {
      await refreshClasses();
      if(classes.length) {classId=classes[0].id; await refreshRoster(classId);}
    } catch(e) {message=errorText(e); report('Impossible de lire les classes',true);}
    finally {loading=false;}
  });
  async function choose(id:number) {
    if(pending||loading||classId===id) return;
    if(hasDraft()) {
      if(!window.confirm('Abandonner la saisie non validée ?')) return;
    }
    classId=id; roster=[]; groups=[];relations=[];resetClassView(); loading=true; message=''; notice=''; search=''; showRetired=false; adding=false; importing=false; renaming=false; creating=false; className=''; preview=[]; paste=''; firstName=''; lastName='';
    try {await refreshRoster(id);}
    catch(e){message=errorText(e);}
    finally{loading=false;}
  }
  let chain=Promise.resolve();
  function save<T>(operation:()=>Promise<Mutation<T>>, apply:(value:T)=>void|Promise<void>, failed?:()=>void) {
    pending++;message='';notice='';report('Enregistrement en cours…',false);
    chain=chain.then(async()=>{
      try {
        const result=await operation();
        await apply(result.value);
        if(result.warning) message=result.warning;
        report(result.warning??(pending>1?'Enregistrement en cours…':'Données enregistrées localement'),!!result.warning);
      } catch(e) {message=errorText(e);report('Modification non enregistrée ou affichage à actualiser',true);failed?.();}
      finally {pending--;}
    });
    return chain;
  }
  function createOrRename(event:SubmitEvent){
    event.preventDefault();
    if(!className.trim()||pending) return;
    if(!renaming && hasOtherDraft() && !window.confirm('Abandonner la saisie non validée ?')) return;
    const name=className.trim();
    if(renaming&&classId!==null){
      save(()=>invoke<Mutation<null>>('rename_class',{id:classId,name}),async()=>{renaming=false;className='';await refreshClasses();});
    } else{
      save(()=>invoke<Mutation<number>>('create_class',{name}),async(id)=>{creating=false;className='';classId=id;roster=[];groups=[];relations=[];resetClassView();search='';adding=false;importing=false;preview=[];paste='';firstName='';lastName='';showRetired=false;await refreshClasses();await refreshRoster(id);});
    }
  }
  function add(event:SubmitEvent) {
    event.preventDefault();
    if(classId===null||pending||!validName({lastName,firstName})) return;
    const id=classId; const names=[{lastName,firstName}];
    save(()=>invoke<Mutation<null>>('add_students',{classId:id,names}),async()=>{lastName='';firstName='';groupFilter=null;await refreshRoster(id);await refreshClasses();});
  }
  function makePreview() {
    try{ preview=parseNames(paste,order);importError=preview.length?'':'Aucun élève trouvé.'; }
    catch(e){preview=[];importError=errorText(e);}
  }
  async function readFile(event:Event) {
    const input=event.currentTarget as HTMLInputElement;
    const file=input.files?.[0];
    if(!file) return;
    try{paste=await file.text();makePreview();}
    catch{importError='Impossible de lire ce fichier.';}
    finally{input.value='';}
  }
  function importNames() {
    if(classId===null||pending||!preview.length||!preview.every(validName))return;
    const id=classId;const names=preview.map(n=>({...n}));
    save(()=>invoke<Mutation<null>>('add_students',{classId:id,names}),async()=>{preview=[];paste='';importing=false;groupFilter=null;await refreshRoster(id);await refreshClasses();});
  }
  function update(student:Student,field:Sort|'active',value:string, input?: HTMLInputElement|HTMLSelectElement) {
    const id=student.id;
    const old=field==='active'?(student.active?'1':'0'):student[field];
    if(value===old&&pending===0)return;
    save(()=>invoke<Mutation<Student>>('update_student',{id,field,value}),async(row)=>{
      roster=roster.map(s=>s.id===id?row:s);
      if(field==='active') await refreshClasses();
    },()=>{if(input){const current=roster.find(s=>s.id===id);input.value=(current&&field!=='active')?current[field]:old;}});
  }
  function edit(event:Event,student:Student,field:Sort){
    const input=event.currentTarget as HTMLInputElement|HTMLSelectElement;
    update(student,field,input.value,input);
  }
  function changeSort(field:Sort) {if(sort===field)descending=!descending;else{sort=field;descending=false;}}
  function hasNameDraft(){return (creating&&!!className.trim())||(renaming&&className.trim()!==(selected?.name??''));}
  function hasDraft(){return hasNameDraft()||hasOtherDraft();}
  function startClassName(mode:'create'|'rename'){
    if(pending||loading)return;
    if((mode==='create'&&creating)||(mode==='rename'&&renaming))return;
    if(hasNameDraft()&&!window.confirm('Abandonner le nom non enregistré ?'))return;
    creating=mode==='create';renaming=mode==='rename';className=renaming?(selected?.name??''):'';
  }
  function cancelClassName(){
    if(hasNameDraft()&&!window.confirm('Abandonner le nom non enregistré ?'))return;
    creating=false;renaming=false;className='';
  }
  function hasOtherDraft() {
    return lifecycle!==null || groupDraft || relationPeer!==null || (adding&&(firstName.trim()||lastName.trim())) || (importing&&(paste.trim()||preview.length));
  }
  function resetClassView(){
    cancelLifecycle();
    view='students';groupFilter=null;groupDraft=false;groupId=null;groupName='';memberIds=[];profileId=null;relationPeer=null;
  }
  function switchView(next:'students'|'groups') {
    if(view===next||pending)return;
    if(hasOtherDraft()&&!window.confirm('Abandonner la saisie non validée ?'))return;
    adding=false;importing=false;paste='';preview=[];lastName='';firstName='';groupDraft=false;profileId=null;relationPeer=null;
    cancelLifecycle();view=next;
  }
  function openGroup(g?:Group) {
    if(groupDraft&&!window.confirm('Abandonner les modifications du groupe ?'))return;
    groupId=g?.id??null;groupName=g?.name??'';memberIds=g?[...g.memberIds]:[];groupDraft=true;
  }
  function toggleMember(id:number,checked:boolean) {
    memberIds=checked?[...new Set([...memberIds,id])]:memberIds.filter(x=>x!==id);
  }
  function saveGroup(event:SubmitEvent){
    event.preventDefault();if(classId===null||pending||!groupName.trim())return;
    const id=classId, gid=groupId, name=groupName.trim(), members=[...memberIds];
    save(()=>invoke<Mutation<number>>('save_group',{classId:id,groupId:gid,name,memberIds:members}),async()=>{groupDraft=false;await refreshRoster(id);});
  }
  function deleteGroup(g:Group){
    if(classId===null||pending||!window.confirm('Supprimer le groupe « '+g.name+' » ? Les fiches des élèves seront conservées.'))return;
    const id=classId;
    save(()=>invoke<Mutation<null>>('delete_group',{classId:id,id:g.id}),async()=>{if(groupFilter===g.id)groupFilter=null;if(groupId===g.id)groupDraft=false;await refreshRoster(id);});
  }
  async function openProfile(id:number){
    if(profileId===id||pending)return;
    if((relationPeer!==null||lifecycle!==null)&&!window.confirm('Abandonner la saisie non validée ?'))return;
    cancelLifecycle();profileId=id;relationPeer=null;relationKind='avoid_pair';relationStrength='preferred';await tick();profileHeading?.focus();
  }
  function closeProfile(){
    if(pending)return;
    if((relationPeer!==null||lifecycle!==null)&&!window.confirm('Abandonner la saisie non validée ?'))return;
    cancelLifecycle();profileId=null;relationPeer=null;
  }
  function setRelation(first:number,second:number,kind:RelationKind,strength:Strength,clearDraft=false){
    if(classId===null||pending)return;
    const id=classId;
    save(()=>invoke<Mutation<null>>('set_relation',{classId:id,first,second,kind,strength}),async()=>{if(clearDraft)relationPeer=null;relations=await invoke<Relation[]>('list_relations',{classId:id});});
  }
  function addRelation(event:SubmitEvent){
    event.preventDefault();
    if(profileId===null||relationPeer===null)return;
    setRelation(profileId,relationPeer,relationKind,relationStrength,true);
  }
  function removeRelation(r:Relation){
    if(classId===null||pending)return;
    const id=classId;
    save(()=>invoke<Mutation<null>>('delete_relation',{classId:id,first:r.studentA,second:r.studentB,kind:r.kind}),async()=>{relations=await invoke<Relation[]>('list_relations',{classId:id});});
  }
  function activeGroupCount(g:Group){return roster.filter(s=>g.memberIds.includes(s.id)&&s.active).length;}
  function showGroup(g:Group){
    if(groupDraft&&!window.confirm('Abandonner les modifications du groupe ?'))return;
    cancelLifecycle();groupDraft=false;groupFilter=g.id;view='students';search='';profileId=null;showRetired=false;
  }
  function cancelLifecycle(){
    lifecycle=null;transferDestination=null;acknowledged=false;
  }
  function beginLifecycle(action:'transfer'|'deleteStudent'|'deleteClass'){
    if(pending)return;
    if(hasDraft()&&!window.confirm('Abandonner la saisie non validée ?'))return;
    cancelLifecycle();
    groupDraft=false;relationPeer=null;adding=false;importing=false;paste='';preview=[];lastName='';firstName='';
    renaming=false;creating=false;
    lifecycle=action;
  }
  function commitTransfer(){
    if(lifecycle!=='transfer'||profileId===null||classId===null||transferDestination===null||pending)return;
    const id=profileId,source=classId,target=transferDestination;
    const name=classes.find(c=>c.id===target)?.name??'la nouvelle classe';
    save(()=>invoke<Mutation<null>>('transfer_student',{id,target}),async()=>{
      cancelLifecycle();profileId=null;relationPeer=null;groupFilter=null;
      await refreshRoster(source);await refreshClasses();notice='Élève transféré vers « '+name+' ».';
    });
  }
  function commitDeletion(){
    if(!acknowledged||pending||classId===null)return;
    if(lifecycle!=='deleteStudent'&&lifecycle!=='deleteClass')return;
    const isClass=lifecycle==='deleteClass',source=classId;
    const id=isClass?source:profileId;if(id===null)return;
    save(()=>invoke<Mutation<number>>(isClass?'permanently_delete_class':'permanently_delete_student',{id}),async()=>{
      cancelLifecycle();profileId=null;relationPeer=null;groupFilter=null;
      if(isClass){
        resetClassView();roster=[];groups=[];relations=[];search='';showRetired=false;
        await refreshClasses();classId=classes[0]?.id??null;
        if(classId!==null)await refreshRoster(classId);
      }else{await refreshRoster(source);await refreshClasses();}
      notice=(isClass?'Classe supprimée':'Élève supprimé')+' définitivement.';
    },()=>{acknowledged=false;});
  }
  let sortedRoster = $derived([...roster].sort((a,b)=>collator.compare(a.lastName,b.lastName)||collator.compare(a.firstName,b.firstName)||a.id-b.id));
  const relationKinds = Object.keys(relationLabels) as RelationKind[];
  const strengths = Object.keys(strengthLabels) as Strength[];
  const criteria = ['sex','placement','talk','solo'] as const;
  const headings: {key:Sort; label:string}[] = [
    {key:'lastName',label:'Nom'},{key:'firstName',label:'Prénom'},{key:'sex',label:'Sexe'},{key:'placement',label:'Placement'},{key:'talk',label:'Bavardage'},{key:'solo',label:'Placement seul'}
  ];
</script>

<div class="workspace">
  <aside>
    <div class="sidebar-head"><h2>Classes <small>{classes.length}/20</small></h2><button class="primary compact" disabled={classes.length>=20||pending>0||loading} onclick={()=>startClassName('create')}>+ Nouvelle</button></div>
    {#if creating}
      <form class="class-form" onsubmit={createOrRename}>
        <label for="new-class">Nom de la classe</label>
        <input id="new-class" placeholder="Ex. 6e A" maxlength="200" bind:value={className} required/>
        <div class="actions"><button type="button" class="compact" onclick={cancelClassName}>Annuler</button><button type="submit" class="primary compact" disabled={pending>0||!className.trim()}>Créer</button></div>
      </form>
    {/if}
    {#if !classes.length && !loading}<p class="muted small">Aucune classe enregistrée.</p>{/if}
    <nav aria-label="Liste des classes">
      {#each classes as c (c.id)}
        <button class={["class-item", {selected:classId===c.id}]} title={c.name} aria-current={classId===c.id?'true':undefined} disabled={pending>0||loading} onclick={()=>choose(c.id)}><strong>{c.name}</strong><span>{c.activeCount} élève{c.activeCount===1?'':'s'}</span></button>
      {/each}
    </nav>
  </aside>
  <section class="content" aria-label="Liste des élèves">
    {#if message}<p class="feedback" role="alert">{message}</p>{/if}
    {#if notice}<p class="notice">{notice}</p>{/if}
    {#if loading}<p class="muted">Chargement…</p>
    {:else if !selected}
      <div class="empty"><h2>Crée ta première classe</h2><p>Ajoute ensuite les élèves et leurs caractéristiques de placement.</p><button class="primary" onclick={()=>startClassName('create')}>Créer une classe</button></div>
    {:else}
      <div class="title-row">
        <div><h2>{selected.name}</h2><p class="muted small">{selected.activeCount} élève{selected.activeCount===1?'':'s'}</p></div>
        <div class="actions"><button class="compact" disabled={pending>0} onclick={()=>renaming?cancelClassName():startClassName('rename')}>Renommer</button><button class="compact danger" disabled={pending>0} onclick={()=>beginLifecycle('deleteClass')}>Supprimer la classe</button></div>
      </div>
      {#if lifecycle==='deleteClass'}
        <section class="confirm-panel" aria-label="Confirmation de suppression de la classe">
          <h3>Supprimer définitivement « {selected.name} » ?</h3>
          <p>Les {roster.length} fiches d’élèves (y compris les élèves retirés), les groupes, les relations et les plans de cette classe seront effacés.</p>
          <p>Par précaution, toutes les anciennes sauvegardes internes, même celles des autres classes, seront supprimées et remplacées par une nouvelle copie. Les fichiers exportés et sauvegardes du système ne sont pas modifiés.</p>
          <label class="member"><input type="checkbox" bind:checked={acknowledged} disabled={pending>0}/> Je comprends que cette suppression est irréversible.</label>
          <div class="actions"><button class="danger-fill" disabled={!acknowledged||pending>0} onclick={commitDeletion}>Supprimer définitivement la classe</button><button disabled={pending>0} onclick={cancelLifecycle}>Annuler</button></div>
        </section>
      {/if}
      {#if renaming}
        <form class="inline-form" onsubmit={createOrRename}><label for="rename-class">Nouveau nom</label><input id="rename-class" required maxlength="200" bind:value={className}/><button type="submit" class="primary compact" disabled={pending>0||!className.trim()}>Valider</button><button type="button" class="compact" onclick={cancelClassName}>Annuler</button></form>
      {/if}
      <div class="tabs" aria-label="Rubriques de la classe">
        <button aria-pressed={view==='students'} disabled={pending>0} onclick={()=>switchView('students')}>Élèves</button>
        <button aria-pressed={view==='groups'} disabled={pending>0} onclick={()=>switchView('groups')}>Groupes ({groups.length})</button>
      </div>
      {#if view==='groups'}
        <div class="toolbar"><button class="primary" disabled={pending>0} onclick={()=>openGroup()}>+ Nouveau groupe</button></div>
        {#if groups.length===0&&!groupDraft}<p class="muted">Aucun groupe enregistré pour cette classe.</p>{/if}
        <div class="group-list">
          {#each groups as g (g.id)}
            <div class="group-row"><div><strong>{g.name}</strong><p class="small muted">{activeGroupCount(g)} élève{activeGroupCount(g)===1?' actif':'s actifs'}</p></div><div class="actions"><button class="compact" disabled={pending>0} onclick={()=>showGroup(g)}>Voir les élèves</button><button class="compact" disabled={pending>0} onclick={()=>openGroup(g)}>Modifier</button><button class="compact" disabled={pending>0} onclick={()=>deleteGroup(g)}>Supprimer</button></div></div>
          {/each}
        </div>
        {#if groupDraft}
          <form class="detail" onsubmit={saveGroup}>
            <h3>{groupId===null?'Créer un groupe':'Modifier le groupe'}</h3>
            <div class="field"><label for="group-name">Nom du groupe</label><input id="group-name" required maxlength="200" bind:value={groupName}/></div>
            <div class="member-tools"><span>{memberIds.length} sélectionné{memberIds.length===1?'':'s'}</span><button type="button" class="compact" onclick={()=>memberIds=roster.filter(s=>s.active).map(s=>s.id)}>Tous les actifs</button><button type="button" class="compact" onclick={()=>memberIds=[]}>Aucun</button></div>
            <div class="member-list">
              {#each sortedRoster as s (s.id)}
                <label class="member"><input type="checkbox" checked={memberIds.includes(s.id)} onchange={e=>toggleMember(s.id,e.currentTarget.checked)}/>{studentLabel(s,roster)}{s.active?'':' (retiré)'}</label>
              {:else}<p class="muted">Ajoute d'abord des élèves à la classe.</p>{/each}
            </div>
            <div class="actions"><button type="submit" class="primary" disabled={pending>0||!groupName.trim()}>Enregistrer le groupe</button><button type="button" onclick={()=>{if(window.confirm('Abandonner les modifications du groupe ?'))groupDraft=false;}}>Annuler</button></div>
          </form>
        {/if}
      {:else}
      <div class="toolbar">
        <button class="primary" disabled={pending>0} onclick={()=>{if(!adding||(!lastName.trim()&&!firstName.trim())||window.confirm('Abandonner la saisie non validée ?')){if(adding){firstName='';lastName='';}adding=!adding;}}}>+ Ajouter un élève</button>
        <button disabled={pending>0} onclick={()=>{if(!importing||(!paste.trim()&&!preview.length)||window.confirm('Abandonner la liste non validée ?')){if(importing){paste='';preview=[];}importing=!importing;}}}>Importer une liste</button>
        <select aria-label="Filtrer par groupe" bind:value={groupFilter}><option value={null}>Classe entière</option>{#each groups as g (g.id)}<option value={g.id}>{g.name}</option>{/each}</select>
        <input class="search" aria-label="Rechercher un élève" placeholder="Rechercher…" bind:value={search}/>
      </div>
      {#if adding}
        <form class="inline-form add-form" onsubmit={add}>
          <div class="field"><label for="last">Nom</label><input id="last" bind:value={lastName} maxlength="200" required/></div>
          <div class="field"><label for="first">Prénom</label><input id="first" bind:value={firstName} maxlength="200" required/></div>
          <button type="submit" class="primary" disabled={pending>0||!validName({lastName,firstName})}>Ajouter</button>
          <button type="button" onclick={()=>{if(!lastName.trim()&&!firstName.trim()||window.confirm('Abandonner la saisie non validée ?')){adding=false;lastName='';firstName='';}}}>Fermer</button>
        </form>
      {/if}
      {#if importing}
        <div class="import-panel">
          <h3>Importer des élèves</h3>
          <p class="muted small">Colle une liste à deux colonnes (tabulation, point-virgule ou virgule), ou choisis un CSV UTF-8. Les noms composés sont conservés.</p>
          <div class="inline-form"><label for="column-order">Ordre des colonnes</label><select id="column-order" bind:value={order} onchange={()=>{preview=[];}}><option value="lastFirst">Nom, prénom</option><option value="firstLast">Prénom, nom</option></select><label class="file-label">Fichier CSV <input type="file" accept=".csv,.tsv,.txt,text/csv,text/plain" onchange={readFile}/></label></div>
          <textarea aria-label="Liste à importer" placeholder={'EXEMPLE\tCamille\nNOM COMPOSÉ\tAlex'} rows="5" bind:value={paste} oninput={()=>{preview=[];importError='';}}></textarea>
          <div class="actions"><button onclick={makePreview}>Prévisualiser</button><button onclick={()=>{if(!paste.trim()&&!preview.length||window.confirm('Abandonner la liste non validée ?')){importing=false;paste='';preview=[];}}}>Fermer</button></div>
          {#if importError}<p class="feedback" role="alert">{importError}</p>{/if}
          {#if preview.length}
            <p class="muted small">Vérifie les deux colonnes avant d’ajouter {preview.length} élève{preview.length===1?'':'s'}. Les homonymes sont autorisés.</p>
            <div class="preview"><table><thead><tr><th>Nom</th><th>Prénom</th><th></th></tr></thead><tbody>
              {#each preview as row,i}
                <tr><td><input aria-label={'Nom '+(i+1)} bind:value={row.lastName} maxlength="200"/></td><td><input aria-label={'Prénom '+(i+1)} bind:value={row.firstName} maxlength="200"/></td><td><button class="compact" aria-label={'Retirer la ligne '+(i+1)} onclick={()=>preview=preview.filter((_,index)=>index!==i)}>Retirer</button></td></tr>
              {/each}
            </tbody></table></div>
            <button class="primary" disabled={pending>0||!preview.every(validName)} onclick={importNames}>Ajouter les {preview.length} élèves</button>
          {/if}
        </div>
      {/if}
      {#if profile}
        <section class="detail" aria-label="Fiche individuelle">
          <div class="title-row"><div><h3 bind:this={profileHeading} tabindex="-1">Fiche de {studentLabel(profile,roster)}</h3>{#if !profile.active}<p class="muted small">Élève retiré</p>{/if}</div><button class="compact" onclick={closeProfile}>Fermer la fiche</button></div>
          <div class="profile-fields">
            <label class="field">Nom <input maxlength="200" value={profile.lastName} onchange={e=>profile&&edit(e,profile,'lastName')}/></label>
            <label class="field">Prénom <input maxlength="200" value={profile.firstName} onchange={e=>profile&&edit(e,profile,'firstName')}/></label>
            {#each criteria as key}
              <label class="field">{headings.find(h=>h.key===key)?.label}<select aria-label={'Fiche : '+headings.find(h=>h.key===key)?.label} value={profile[key]} onchange={e=>profile&&edit(e,profile,key)}>{#each options[key] as option}<option value={option[0]}>{option[1]}</option>{/each}</select></label>
            {/each}
          </div>
          <h3>Relations entre élèves</h3>
          {#each profileRelations as {r,peer} (r.studentA+'-'+r.studentB+'-'+r.kind)}
            <div class="relation-row">
              <div><strong>{peer?studentLabel(peer,roster):'Élève introuvable'}</strong>{#if peer&&!peer.active}<span class="muted small"> (retiré)</span>{/if}<p class="small">{relationLabels[r.kind]}</p>{#if hasConflict(relations,r)}<p class="conflict small">Consignes contradictoires pour ce binôme.</p>{/if}</div>
              <select aria-label={'Priorité '+relationLabels[r.kind]+' '+(peer?studentLabel(peer,roster):'')} value={r.strength} disabled={pending>0} onchange={e=>setRelation(r.studentA,r.studentB,r.kind,e.currentTarget.value as Strength)}>{#each strengths as st}<option value={st}>{strengthLabels[st]}</option>{/each}</select>
              <button class="compact" disabled={pending>0} aria-label={'Supprimer la relation '+relationLabels[r.kind]+' '+(peer?studentLabel(peer,roster):'')} onclick={()=>removeRelation(r)}>Supprimer</button>
            </div>
          {:else}<p class="muted small">Aucune relation enregistrée.</p>{/each}
          <form class="inline-form" onsubmit={addRelation}>
            <label class="field">Autre élève<select aria-label="Autre élève" bind:value={relationPeer} required><option value={null}>Choisir…</option>{#each sortedRoster.filter(s=>s.id!==profileId&&s.active) as s (s.id)}<option value={s.id}>{studentLabel(s,roster)}</option>{/each}</select></label>
            <label class="field">Relation<select aria-label="Relation" bind:value={relationKind}>{#each relationKinds as kind}<option value={kind}>{relationLabels[kind]}</option>{/each}</select></label>
            <label class="field">Priorité<select aria-label="Priorité" bind:value={relationStrength}>{#each strengths as st}<option value={st}>{strengthLabels[st]}</option>{/each}</select></label>
            <button type="submit" class="primary compact" disabled={pending>0||relationPeer===null}>{existingRelation?'Mettre à jour la relation':'Ajouter la relation'}</button>
          </form>
          <div class="actions lifecycle-actions">
            <button class="compact" disabled={pending>0||classes.length<2} onclick={()=>beginLifecycle('transfer')}>Transférer vers une autre classe</button>
            <button class="compact danger" disabled={pending>0} onclick={()=>beginLifecycle('deleteStudent')}>Supprimer l’élève</button>
          </div>
          {#if lifecycle==='transfer'}
            <section class="confirm-panel" aria-label="Transfert d’élève">
              <h3>Transférer {studentLabel(profile,roster)}</h3>
              <p>La fiche, ses caractéristiques et son statut seront conservés. Les groupes et les relations avec les élèves de la classe actuelle ne seront pas transférés.</p>
              <label class="field">Classe de destination<select bind:value={transferDestination} disabled={pending>0}><option value={null}>Choisir…</option>{#each classes.filter(c=>c.id!==classId) as c}<option value={c.id}>{c.name}</option>{/each}</select></label>
              <div class="actions"><button class="primary" disabled={transferDestination===null||pending>0} onclick={commitTransfer}>Confirmer le transfert</button><button disabled={pending>0} onclick={cancelLifecycle}>Annuler</button></div>
            </section>
          {:else if lifecycle==='deleteStudent'}
            <section class="confirm-panel" aria-label="Confirmation de suppression de l’élève">
              <h3>Supprimer définitivement {studentLabel(profile,roster)} ?</h3>
              <p>Sa fiche, son appartenance aux groupes, ses relations et ses placements dans les plans seront effacés. Pour le retirer temporairement, utilise plutôt « Retirer » dans le tableau.</p>
              <p>Toutes les anciennes sauvegardes internes seront supprimées et remplacées par une nouvelle copie. Les fichiers exportés et sauvegardes du système ne sont pas modifiés.</p>
              <label class="member"><input type="checkbox" bind:checked={acknowledged} disabled={pending>0}/> Je comprends que cette suppression est irréversible.</label>
              <div class="actions"><button class="danger-fill" disabled={!acknowledged||pending>0} onclick={commitDeletion}>Supprimer définitivement l’élève</button><button disabled={pending>0} onclick={cancelLifecycle}>Annuler</button></div>
            </section>
          {/if}
        </section>
      {/if}
      <div class="table-wrap">
        <table class="roster">
          <thead><tr>{#each headings as h}<th aria-sort={sort===h.key?(descending?'descending':'ascending'):'none'}><button class="sort" onclick={()=>changeSort(h.key)}>{h.label}{sort===h.key?(descending?' ↓':' ↑'):''}</button></th>{/each}<th>Relations</th><th><span class="sr-only">Actions</span></th></tr></thead>
          <tbody>
          {#each visible as s (s.id)}
            <tr class={{retired:!s.active}}>
              <td><button class="name-button" aria-label={'Ouvrir la fiche de '+studentLabel(s,roster)} onclick={()=>openProfile(s.id)}>{s.lastName}</button></td>
              <td>{s.firstName}{studentLabel(s,roster).slice((s.firstName+' '+s.lastName).length)}</td>
              {#each criteria as key}
                <td><select aria-label={headings.find(h=>h.key===key)?.label+' de '+studentLabel(s,roster)} value={s[key]} onchange={e=>edit(e,s,key)}>{#each options[key] as option}<option value={option[0]}>{option[1]}</option>{/each}</select></td>
              {/each}
              <td><button class="compact" aria-label={'Relations de '+studentLabel(s,roster)} onclick={()=>openProfile(s.id)}>{relationCount.get(s.id)??0}</button></td>
              <td><button class="compact action" disabled={pending>0} onclick={()=>update(s,'active',s.active?'0':'1')}>{s.active?'Retirer':'Réintégrer'}</button></td>
            </tr>
          {:else}
            <tr><td colspan="8" class="empty-row">{search?'Aucun élève correspondant.':'Aucun élève à afficher.'}</td></tr>
          {/each}
          </tbody>
        </table>
      </div>
      <div class="table-foot"><span class="muted small">Les modifications sont enregistrées automatiquement après chaque champ.</span>{#if retiredCount}<label class="small"><input type="checkbox" bind:checked={showRetired}/> Afficher les élèves retirés ({retiredCount})</label>{/if}</div>
      {/if}
    {/if}
  </section>
</div>
<style>
  .workspace{display:grid;grid-template-columns:210px minmax(0,1fr);gap:20px;margin-top:24px;align-items:start}
  aside,.content{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:16px;min-width:0}
  .sidebar-head,.title-row,.toolbar,.actions,.inline-form,.table-foot{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
  .sidebar-head,.title-row,.table-foot{justify-content:space-between}
  h2,h3,p{margin:0;overflow-wrap:anywhere}.title-row>div,.group-row>div{min-width:0;max-width:100%}select,input{max-width:100%}h2{font-size:20px}h3{font-size:16px;margin-bottom:8px}small,.small{font-size:12px}.muted{color:var(--muted)}
  .sidebar-head h2{font-size:15px}.sidebar-head small{font-weight:400;color:var(--muted)}
  button,input,select,textarea{font:inherit;color:var(--fg);border:1px solid var(--line);border-radius:6px;background:var(--surface);padding:8px 10px;min-width:0}
  button{cursor:pointer;white-space:nowrap}button:hover{border-color:var(--accent);background:var(--soft)}button:disabled{opacity:.5;cursor:default}
  input:focus,select:focus,textarea:focus,button:focus-visible{outline:2px solid var(--accent);outline-offset:1px}
  .compact{padding:5px 8px;font-size:12px}.primary{background:#465e80;color:white;border-color:#465e80;font-weight:600}.primary:hover{background:#354a66;color:white}
  nav{display:grid;gap:5px;margin-top:14px}.class-item{text-align:left;display:flex;flex-direction:column;gap:2px;white-space:normal;overflow-wrap:anywhere;width:100%}.class-item span{font-size:12px;color:var(--muted)}
  .class-item.selected{background:var(--soft);border-color:var(--accent)}.class-form{display:grid;gap:6px;margin-top:12px}.class-form label,.field label{font-size:12px;color:var(--muted)}
  .toolbar{margin:18px 0 12px}.search{margin-left:auto;max-width:210px;flex:1;min-width:130px}
  .inline-form,.import-panel{padding:12px;background:var(--bg);border:1px solid var(--line);border-radius:8px;margin:12px 0}.inline-form .field{flex:1;display:grid;gap:4px;min-width:110px}.add-form{align-items:flex-end}
  .import-panel .inline-form{border:0;padding:0}.file-label{font-size:12px;color:var(--muted);max-width:100%}.file-label input{max-width:230px}
  textarea{display:block;width:100%;resize:vertical;margin:10px 0;white-space:pre}.preview{max-height:250px;overflow:auto;margin:8px 0}.preview input{width:100%}.preview table{width:100%}
  .feedback{background:var(--soft);color:var(--fg);padding:10px;border-left:3px solid #b75a48;margin:0 0 12px;overflow-wrap:anywhere}
  .table-wrap{overflow:auto;max-height:58vh;border:1px solid var(--line);border-radius:8px}table{border-collapse:separate;border-spacing:0;text-align:left;min-width:100%}
  th{position:sticky;top:0;background:var(--soft);z-index:1;font-size:12px;padding:4px;white-space:nowrap}td{padding:3px;border-top:1px solid var(--line)}
  .roster{min-width:790px}.roster select{width:100%;padding:6px 5px;border-color:transparent;font-size:12px}.roster select:focus{border-color:var(--accent)}
  .roster td:nth-child(1),.roster td:nth-child(2){min-width:105px;max-width:150px}.roster td:nth-child(3){min-width:105px}.roster td:nth-child(4){min-width:145px}.roster td:nth-child(5){min-width:135px}.roster td:nth-child(6){min-width:100px}
  .sort{background:transparent;border:0;padding:5px;font-weight:650}.action{font-size:11px}.retired{opacity:.65}.table-foot{margin-top:12px}.table-foot label{display:flex;align-items:center;gap:5px}
  .empty{padding:36px 12px;text-align:center}.empty p{color:var(--muted);margin:8px 0 18px}.empty-row{text-align:center;padding:24px;color:var(--muted)}
  .tabs{display:flex;gap:6px;border-bottom:1px solid var(--line);margin-top:16px;padding-bottom:8px}.tabs button[aria-pressed=true]{background:var(--soft);border-color:var(--accent);font-weight:650}
  .group-list{display:grid;gap:8px}.group-row,.relation-row{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;border:1px solid var(--line);border-radius:8px;padding:10px;margin-bottom:6px}.group-row strong,.relation-row strong{overflow-wrap:anywhere}
  .detail{padding:14px;background:var(--bg);border:1px solid var(--line);border-radius:8px;margin:12px 0}.detail .field{display:grid;gap:4px;flex:1;min-width:120px;font-size:12px}.member-tools{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:12px 0}.member-list{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:6px;max-height:300px;overflow:auto;margin-bottom:12px}.member{display:flex;align-items:center;gap:7px;overflow-wrap:anywhere;font-size:13px}.profile-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px;margin:10px 0 20px}.relation-row>div{flex:1;min-width:140px}.conflict{color:var(--danger-text);font-weight:600}.name-button{white-space:normal;overflow-wrap:anywhere;text-align:left;background:transparent;border:0;text-decoration:underline;padding:4px;font-size:12px;font-weight:600}.roster td:nth-child(2){font-size:12px;overflow-wrap:anywhere}.roster{min-width:850px}.roster td:first-child,.roster th:first-child{position:sticky;left:0;background:var(--surface);z-index:1;box-shadow:1px 0 var(--line)}.roster th:first-child{background:var(--soft);z-index:3;top:0}.roster td:nth-child(2){overflow-wrap:anywhere}.profile-fields .field,.detail .field{min-width:0;max-width:100%}
  .notice{background:var(--soft);padding:10px;border-left:3px solid var(--accent);margin-bottom:12px}.confirm-panel{display:grid;gap:12px;margin:12px 0;padding:14px;border:1px solid #b75a48;border-radius:8px;background:var(--surface)}.confirm-panel p{font-size:13px}.confirm-panel h3{margin:0}.confirm-panel .field{max-width:320px}.danger{border-color:#b75a48}.danger-fill{background:#a53e32;color:white;border-color:#a53e32;font-weight:600}.danger-fill:hover{background:#8c3026;color:white}.lifecycle-actions{margin-top:16px;padding-top:12px;border-top:1px solid var(--line)}
  .sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
  @media(max-width:1120px){ .workspace{grid-template-columns:minmax(0,1fr);gap:10px;margin-top:12px}nav{display:flex;gap:6px;overflow-x:auto;padding-bottom:5px}.class-item{flex:0 0 115px;overflow:hidden;align-self:stretch}.class-item strong{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;line-clamp:2;overflow:hidden;text-overflow:ellipsis}.sidebar-head{gap:4px}.search{margin-left:0}.table-wrap{max-height:55vh}}
</style>
