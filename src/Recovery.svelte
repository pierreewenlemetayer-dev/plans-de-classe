<script lang="ts">
  import {invoke} from '@tauri-apps/api/core';
  import {onMount,untrack} from 'svelte';
  import {type StartupStatus,type EmergencyResult,type RecoveryBackup,type RecoveryPreview} from './recovery';
  import {yearLabel} from './school-year';
  let {initial,onReady,registerLeave}:{initial:StartupStatus;onReady:(dark:boolean)=>void;registerLeave:(guard:(()=>boolean)|null)=>void}=$props();
  let current=$state<StartupStatus>(untrack(()=>({...initial})));
  let copies=$state<RecoveryBackup[]>([]);
  let pending=$state<RecoveryPreview|null>(null);
  let acknowledged=$state(false),confirmation=$state('');
  let busy=$state(false),loading=$state(false),error=$state(''),listError=$state('');
  let result=$state<EmergencyResult|null>(null),empty=$state(false);
  let candidates=$derived(copies.filter(c=>c.kind!=='recoveryOriginal'));
  let raw=$derived(copies.filter(c=>c.kind==='recoveryOriginal'));
  let active=$derived(pending?.preview.classes.reduce((n,c)=>n+c.active,0)??0);
  let retired=$derived(pending?.preview.classes.reduce((n,c)=>n+c.retired,0)??0);
  const titleOf=(c:RecoveryBackup)=>c.kind==='daily'?'Sauvegarde quotidienne':c.kind==='migration'?'Avant mise à jour':'Avant restauration';
  const dateOf=(date:string)=>new Intl.DateTimeFormat('fr-FR',{dateStyle:'medium',timeStyle:'short'}).format(new Date(date));
  const err=(e:unknown)=>e instanceof Error?e.message:String(e);
  async function refresh(){
    if(!current.canRecover)return;
    loading=true;listError='';
    try{copies=await invoke<RecoveryBackup[]>('list_backups');}
    catch(e){copies=[];listError=err(e);}
    finally{loading=false;}
  }
  onMount(()=>{
    registerLeave(()=>{
      if(busy){error='Attends la fin de l’opération de récupération avant de fermer.';return false;}
      if(pending||empty)return window.confirm('Abandonner la récupération préparée ?');
      return true;
    });
    void refresh();
    return ()=>{registerLeave(null);void invoke('cancel_restore').catch(()=>{});};
  });
  async function run(task:()=>Promise<void>){
    if(busy)return;
    busy=true;error='';
    try{await task();}catch(e){error=err(e);}
    finally{busy=false;}
  }
  async function retry(){
    await run(async()=>{
      pending=null;acknowledged=false;empty=false;confirmation='';
      current=await invoke<StartupStatus>('retry_startup');
      if(current.ready)onReady(current.dark);
      else if(current.canRecover)await refresh();
      else copies=[];
    });
  }
  async function choose(id?:string){
    if(!current.canRecover||empty||pending||busy)return;
    await run(async()=>{
      acknowledged=false;
      pending=id?await invoke<RecoveryPreview>('preview_local_backup',{id}):await invoke<RecoveryPreview|null>('preview_external_backup');
    });
  }
  async function cancelPreview(){
    await run(async()=>{await invoke('cancel_restore');pending=null;acknowledged=false;});
  }
  async function recover(){
    if(!current.canRecover||!pending||!acknowledged||busy)return;
    const ticket=pending.ticket;
    await run(async()=>{
      result=await invoke<EmergencyResult>('recover_from_backup',{ticket,confirmed:true});
      pending=null;acknowledged=false;
    });
  }
  async function startEmpty(){
    if(!current.canRecover||pending||!empty||confirmation!=='VIDE'||busy)return;
    await run(async()=>{
      result=await invoke<EmergencyResult>('recover_empty',{confirmation});
      confirmation='';empty=false;
    });
  }
</script>

<section class="recovery" aria-label="Récupération d’urgence">
  {#if result}
    <h1>Récupération terminée</h1>
    <div class="panel">
      <p class="success" role="status">La base de données a été installée et contrôlée. Le logiciel peut reprendre son fonctionnement normal.</p>
      {#if result.originalArchive}<p>Les fichiers d’origine ont été préservés dans le dossier des sauvegardes, sous le nom :</p><p class="archive">{result.originalArchive}</p><p class="muted small">Cette copie brute peut contenir des données d’élèves. Elle n’est pas une sauvegarde vérifiée et ne doit pas être restaurée directement.</p>{:else}<p>Aucun fichier de base d’origine n’était présent.</p>{/if}
      <p>Les sauvegardes existantes n’ont pas été remplacées.</p>
      <button class="primary" onclick={()=>result&&onReady(result.dark)}>Ouvrir Plans de classe</button>
    </div>
  {:else}
    <h1>Récupération d’urgence</h1>
    <div class="panel">
      <p class="problem" role="alert">{current.message}</p>
      {#if current.canRecover}
        <p>Tu peux examiner une sauvegarde, puis la restaurer. Les fichiers d’origine seront conservés avant tout remplacement.</p>
      {:else}
        <p>La récupération est bloquée tant que le logiciel ne dispose pas d’un accès sûr aux données. Aucun remplacement n’est possible dans cet état.</p>
      {/if}
      <div class="actions"><button disabled={busy||loading} onclick={retry}>Réessayer l’ouverture</button></div>
      {#if error}<p class="problem" role="alert">{error}</p>{/if}
      {#if current.canRecover}
        <h2>Sauvegardes</h2>
        {#if listError}<p class="problem" role="alert">Impossible de lire les copies internes : {listError}</p>{:else if loading}<p class="muted">Recherche des copies…</p>{:else if !candidates.length}<p class="muted">Aucune sauvegarde interne disponible. Tu peux examiner un fichier externe.</p>{/if}
        <div class="backups">
          {#each candidates as c (c.id)}
            <div class="backup-row"><div><strong>{titleOf(c)}</strong><p class="muted small">{dateOf(c.modified)} · {Math.ceil(c.size/1024)} Kio</p></div><button disabled={busy||loading||pending!==null||empty} aria-label={'Examiner '+c.id} onclick={()=>choose(c.id)}>Examiner</button></div>
          {/each}
        </div>
        {#if raw.length}<p class="small muted">{raw.length} copie(s) brute(s) de récupération déjà conservée(s), non restaurables directement.</p>{/if}
        <div class="actions"><button class="primary" disabled={busy||pending!==null||empty} onclick={()=>choose()}>Choisir une sauvegarde externe</button></div>
        {#if pending}
          <section class="preview" aria-label="Aperçu de la sauvegarde">
            <h2>Aperçu de la sauvegarde</h2>
            <p class="archive">{pending.preview.source}</p>
            <p class="small muted">Année scolaire : {yearLabel(pending.preview.schoolYear)} · Format {pending.preview.schemaVersion}</p>
            <div class="counts">
              {#each [{n:pending.preview.classes.length,label:'Classes'},{n:active,label:'Élèves actifs'},{n:retired,label:'Élèves retirés'},{n:pending.preview.groups,label:'Groupes'},{n:pending.preview.relations,label:'Relations'},{n:pending.preview.rooms,label:'Salles'},{n:pending.preview.plans,label:'Plans'}] as item}
                <div><strong>{item.n}</strong><span>{item.label}</span></div>
              {/each}
            </div>
            {#if pending.preview.classes.length}<div class="class-list"><table><thead><tr><th>Classe</th><th>Actifs</th><th>Retirés</th></tr></thead><tbody>{#each pending.preview.classes as c}<tr><td>{c.name}</td><td>{c.active}</td><td>{c.retired}</td></tr>{/each}</tbody></table></div>{/if}
            <p class="small muted">Intégrité et compatibilité vérifiées. Aucune fusion n’est effectuée.</p>
            <label class="confirm"><input type="checkbox" bind:checked={acknowledged} disabled={busy}/> Je souhaite remplacer la base indisponible par cette sauvegarde.</label>
            <div class="actions"><button disabled={busy} onclick={cancelPreview}>Annuler</button><button class="primary" disabled={busy||!acknowledged} onclick={recover}>Restaurer cette sauvegarde</button></div>
          </section>
        {/if}
        <hr/>
        {#if empty}
          <div class="preview"><h2>Repartir avec une base vide</h2><p class="problem">Aucun élève, classe, salle ou plan ne sera chargé. L’ancienne base sera préservée sous forme de copie brute, et les sauvegardes existantes resteront disponibles.</p>
            <label class="field">Saisis <strong>VIDE</strong> pour confirmer <input aria-label="Confirmation du nouveau départ" bind:value={confirmation} autocomplete="off" disabled={busy}/></label>
            <div class="actions"><button disabled={busy} onclick={()=>{empty=false;confirmation='';}}>Annuler</button><button class="danger" disabled={busy||confirmation!=='VIDE'} onclick={startEmpty}>Créer une base vide</button></div>
          </div>
        {:else}
          <button disabled={busy||pending!==null} onclick={()=>{empty=true;confirmation='';error='';}}>Repartir avec une base vide</button>
          <p class="muted small">À utiliser seulement si aucune sauvegarde utilisable ne peut être retrouvée.</p>
        {/if}
      {/if}
      {#if busy}<p class="muted small" role="status">Opération en cours…</p>{/if}
    </div>
  {/if}
</section>
<style>
  .recovery{width:min(90%,760px);margin:38px auto;flex:1}
  h1{font-size:clamp(25px,4vw,36px);margin:0 0 20px;font-weight:650}h2{font-size:17px;margin:18px 0 10px}
  .panel{border:1px solid var(--line);border-radius:12px;padding:24px;background:var(--surface)}
  p{margin:0 0 10px}.problem{border-left:3px solid #b75a48;padding:9px 12px;border-radius:4px;background:var(--bg);overflow-wrap:anywhere}.success{border-left:3px solid #3c835f;padding:9px 12px;background:var(--bg)}
  .small{font-size:12px}.muted{color:var(--muted)}.archive{overflow-wrap:anywhere;font-weight:600}
  button,input{font:inherit;color:var(--fg)}button{border:1px solid var(--line);background:var(--surface);padding:8px 12px;border-radius:7px;cursor:pointer;font-size:13px}
  button:disabled{opacity:.5;cursor:default}button:focus-visible,input:focus-visible{outline:2px solid var(--accent);outline-offset:3px}
  .primary{background:#465e80;color:white;border-color:#465e80;font-weight:600}.danger{background:#a33d39;color:white;border-color:#a33d39}
  .actions{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0}.backups{display:grid;gap:6px;max-height:250px;overflow:auto}
  .backup-row{display:flex;justify-content:space-between;align-items:center;gap:12px;border:1px solid var(--line);border-radius:7px;padding:8px 10px}.backup-row>div{min-width:0;overflow-wrap:anywhere}.backup-row p{margin:0}.class-list td{overflow-wrap:anywhere;max-width:280px}
  .preview{border:1px solid var(--accent);background:var(--bg);padding:15px;border-radius:9px;margin:12px 0}.preview h2{margin-top:0}
  .counts{display:grid;grid-template-columns:repeat(auto-fit,minmax(78px,1fr));gap:5px;margin:12px 0}.counts>div{display:grid;background:var(--surface);border:1px solid var(--line);border-radius:6px;padding:7px}.counts strong{font-size:20px}.counts span{color:var(--muted);font-size:11px}
  .class-list{max-height:140px;overflow:auto;margin:8px 0}table{width:100%;border-collapse:collapse;font-size:13px}th,td{text-align:left;padding:5px 8px;border-bottom:1px solid var(--line)}th{background:var(--soft)}
  .confirm,.field{display:flex;align-items:center;flex-wrap:wrap;gap:8px;font-size:13px}.field input{background:var(--surface);border:1px solid var(--line);padding:7px;border-radius:6px;max-width:180px}hr{border:0;border-top:1px solid var(--line);margin:20px 0}
</style>
