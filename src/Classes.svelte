<script lang="ts">
  import { invoke } from '@tauri-apps/api/core';
  import { onMount } from 'svelte';
  import { options, parseNames, validName, type ClassSummary, type Student, type Name, type Mutation } from './roster';
  let { report } : { report: (message: string, error: boolean) => void } = $props();
  let classes = $state<ClassSummary[]>([]);
  let classId = $state<number | null>(null);
  let roster = $state<Student[]>([]);
  let pending = $state(0);
  let loading = $state(true);
  let message = $state('');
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
  let visible = $derived(roster.filter(s => (showRetired || s.active) && normalize(s.lastName+' '+s.firstName+' '+s.firstName+' '+s.lastName).includes(normalize(search.trim()))).sort((a,b)=>{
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
    const rows = await invoke<Student[]>('list_students',{classId:id});
    if(classId===id) roster=rows;
  }
  onMount(async()=>{
    try {
      await refreshClasses();
      if(classes.length) {classId=classes[0].id; await refreshRoster(classId);}
    } catch(e) {message=errorText(e); report('Impossible de lire les classes',true);}
    finally {loading=false;}
  });
  async function choose(id:number) {
    if(pending||loading||classId===id) return;
    if((adding && (firstName.trim()||lastName.trim())) || (importing && (paste.trim()||preview.length))) {
      if(!window.confirm('Abandonner la saisie non validée ?')) return;
    }
    classId=id; roster=[]; loading=true; message=''; search=''; showRetired=false; adding=false; importing=false; renaming=false; preview=[]; paste=''; firstName=''; lastName='';
    try {await refreshRoster(id);}
    catch(e){message=errorText(e);}
    finally{loading=false;}
  }
  let chain=Promise.resolve();
  function save<T>(operation:()=>Promise<Mutation<T>>, apply:(value:T)=>void|Promise<void>, failed?:()=>void) {
    pending++;message='';report('Enregistrement en cours…',false);
    chain=chain.then(async()=>{
      try {
        const result=await operation();
        await apply(result.value);
        if(result.warning) message=result.warning;
        report(result.warning??'Données enregistrées localement',!!result.warning);
      } catch(e) {message=errorText(e);report('Modification non enregistrée ou affichage à actualiser',true);failed?.();}
      finally {pending--;}
    });
    return chain;
  }
  function createOrRename(event:SubmitEvent){
    event.preventDefault();
    if(!className.trim()||pending) return;
    if(!renaming && ((adding && (firstName.trim()||lastName.trim())) || (importing && (paste.trim()||preview.length))) && !window.confirm('Abandonner la saisie non validée ?')) return;
    const name=className.trim();
    if(renaming&&classId!==null){
      save(()=>invoke<Mutation<null>>('rename_class',{id:classId,name}),async()=>{renaming=false;className='';await refreshClasses();});
    } else{
      save(()=>invoke<Mutation<number>>('create_class',{name}),async(id)=>{creating=false;className='';classId=id;roster=[];search='';adding=false;importing=false;preview=[];paste='';firstName='';lastName='';showRetired=false;await refreshClasses();await refreshRoster(id);});
    }
  }
  function add(event:SubmitEvent) {
    event.preventDefault();
    if(classId===null||pending||!validName({lastName,firstName})) return;
    const id=classId;
    save(()=>invoke<Mutation<null>>('add_students',{classId:id,names:[{lastName,firstName}]}),async()=>{lastName='';firstName='';await refreshRoster(id);await refreshClasses();});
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
    save(()=>invoke<Mutation<null>>('add_students',{classId:id,names}),async()=>{preview=[];paste='';importing=false;await refreshRoster(id);await refreshClasses();});
  }
  function update(student:Student,field:Sort|'active',value:string, input?: HTMLInputElement|HTMLSelectElement) {
    const id=student.id;
    const old=field==='active'?(student.active?'1':'0'):student[field];
    if(value===old)return;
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
  const criteria = ['sex','placement','talk','solo'] as const;
  const headings: {key:Sort; label:string}[] = [
    {key:'lastName',label:'Nom'},{key:'firstName',label:'Prénom'},{key:'sex',label:'Sexe'},{key:'placement',label:'Placement'},{key:'talk',label:'Bavardage'},{key:'solo',label:'Placement seul'}
  ];
</script>

<div class="workspace">
  <aside>
    <div class="sidebar-head"><h2>Classes <small>{classes.length}/20</small></h2><button class="primary compact" disabled={classes.length>=20||pending>0||loading} onclick={()=>{creating=true;renaming=false;className='';}}>+ Nouvelle</button></div>
    {#if creating}
      <form class="class-form" onsubmit={createOrRename}>
        <label for="new-class">Nom de la classe</label>
        <input id="new-class" placeholder="Ex. 6e A" maxlength="200" bind:value={className} required/>
        <div class="actions"><button type="button" class="compact" onclick={()=>creating=false}>Annuler</button><button type="submit" class="primary compact" disabled={pending>0||!className.trim()}>Créer</button></div>
      </form>
    {/if}
    {#if !classes.length && !loading}<p class="muted small">Aucune classe enregistrée.</p>{/if}
    <nav aria-label="Liste des classes">
      {#each classes as c (c.id)}
        <button class={["class-item", {selected:classId===c.id}]} aria-current={classId===c.id?'true':undefined} disabled={pending>0||loading} onclick={()=>choose(c.id)}><strong>{c.name}</strong><span>{c.activeCount} élève{c.activeCount===1?'':'s'}</span></button>
      {/each}
    </nav>
  </aside>
  <section class="content" aria-label="Liste des élèves">
    {#if message}<p class="feedback" role="alert">{message}</p>{/if}
    {#if loading}<p class="muted">Chargement…</p>
    {:else if !selected}
      <div class="empty"><h2>Crée ta première classe</h2><p>Ajoute ensuite les élèves et leurs caractéristiques de placement.</p><button class="primary" onclick={()=>{creating=true;className='';}}>Créer une classe</button></div>
    {:else}
      <div class="title-row">
        <div><h2>{selected.name}</h2><p class="muted small">{selected.activeCount} élève{selected.activeCount===1?'':'s'}</p></div>
        <button class="compact" disabled={pending>0} onclick={()=>{renaming=!renaming;creating=false;className=selected?.name??'';}}>Renommer</button>
      </div>
      {#if renaming}
        <form class="inline-form" onsubmit={createOrRename}><label for="rename-class">Nouveau nom</label><input id="rename-class" required maxlength="200" bind:value={className}/><button type="submit" class="primary compact" disabled={pending>0||!className.trim()}>Valider</button><button type="button" class="compact" onclick={()=>renaming=false}>Annuler</button></form>
      {/if}
      <div class="toolbar">
        <button class="primary" disabled={pending>0} onclick={()=>{adding=!adding;}}>+ Ajouter un élève</button>
        <button disabled={pending>0} onclick={()=>{importing=!importing;}}>Importer une liste</button>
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
      <div class="table-wrap">
        <table class="roster">
          <thead><tr>{#each headings as h}<th aria-sort={sort===h.key?(descending?'descending':'ascending'):'none'}><button class="sort" onclick={()=>changeSort(h.key)}>{h.label}{sort===h.key?(descending?' ↓':' ↑'):''}</button></th>{/each}<th><span class="sr-only">Actions</span></th></tr></thead>
          <tbody>
          {#each visible as s (s.id)}
            <tr class={{retired:!s.active}}>
              <td><input aria-label={'Nom de '+s.firstName+' '+s.lastName} value={s.lastName} maxlength="200" onchange={e=>edit(e,s,'lastName')}/></td>
              <td><input aria-label={'Prénom de '+s.firstName+' '+s.lastName} value={s.firstName} maxlength="200" onchange={e=>edit(e,s,'firstName')}/></td>
              {#each criteria as key}
                <td><select aria-label={headings.find(h=>h.key===key)?.label+' de '+s.firstName+' '+s.lastName} value={s[key]} onchange={e=>edit(e,s,key)}>{#each options[key] as option}<option value={option[0]}>{option[1]}</option>{/each}</select></td>
              {/each}
              <td><button class="compact action" disabled={pending>0} onclick={()=>update(s,'active',s.active?'0':'1')}>{s.active?'Retirer':'Réintégrer'}</button></td>
            </tr>
          {:else}
            <tr><td colspan="7" class="empty-row">{search?'Aucun élève correspondant.':'Aucun élève à afficher.'}</td></tr>
          {/each}
          </tbody>
        </table>
      </div>
      <div class="table-foot"><span class="muted small">Les modifications sont enregistrées automatiquement après chaque champ.</span>{#if retiredCount}<label class="small"><input type="checkbox" bind:checked={showRetired}/> Afficher les élèves retirés ({retiredCount})</label>{/if}</div>
    {/if}
  </section>
</div>
<style>
  .workspace{display:grid;grid-template-columns:210px minmax(0,1fr);gap:20px;margin-top:24px;align-items:start}
  aside,.content{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:16px;min-width:0}
  .sidebar-head,.title-row,.toolbar,.actions,.inline-form,.table-foot{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
  .sidebar-head,.title-row,.table-foot{justify-content:space-between}
  h2,h3,p{margin:0}h2{font-size:20px}h3{font-size:16px;margin-bottom:8px}small,.small{font-size:12px}.muted{color:var(--muted)}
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
  .roster{min-width:790px}.roster input,.roster select{width:100%;padding:6px 5px;border-color:transparent;font-size:12px}.roster input:focus,.roster select:focus{border-color:var(--accent)}
  .roster td:nth-child(1),.roster td:nth-child(2){min-width:105px;max-width:150px}.roster td:nth-child(3){min-width:105px}.roster td:nth-child(4){min-width:145px}.roster td:nth-child(5){min-width:135px}.roster td:nth-child(6){min-width:100px}
  .sort{background:transparent;border:0;padding:5px;font-weight:650}.action{font-size:11px}.retired{opacity:.65}.table-foot{margin-top:12px}.table-foot label{display:flex;align-items:center;gap:5px}
  .empty{padding:36px 12px;text-align:center}.empty p{color:var(--muted);margin:8px 0 18px}.empty-row{text-align:center;padding:24px;color:var(--muted)}
  .sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
  @media(max-width:1120px){.workspace{grid-template-columns:1fr}nav{grid-template-columns:repeat(auto-fit,minmax(115px,1fr));max-height:160px;overflow:auto}.search{margin-left:0}.table-wrap{max-height:55vh}}
</style>
