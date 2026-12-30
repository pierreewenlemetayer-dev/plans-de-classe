<script lang="ts">
  import {invoke} from '@tauri-apps/api/core';
  import {onMount} from 'svelte';
  type BackupInfo={id:string;kind:'daily'|'migration'|'beforeRestore';modified:string;size:number};
  type PreviewClass={name:string;active:number;retired:number};
  type Preview={source:string;schemaVersion:number;classes:PreviewClass[];groups:number;relations:number;rooms:number;plans?:number};
  type Ticket={ticket:number;preview:Preview};
  type RestoreResult={dark:boolean;safety:BackupInfo;warning:string|null};
  let {report,registerLeave,onRestore,onBusyChange}:{
    report:(message:string,error:boolean)=>void;
    registerLeave:(guard:(()=>boolean)|null)=>void;
    onRestore:(dark:boolean)=>void;
    onBusyChange:(busy:boolean)=>void;
  }=$props();
  let copies=$state<BackupInfo[]>([]);
  let busy=$state(false);
  let loading=$state(true);
  let pending=$state<Ticket|null>(null);
  let acknowledged=$state(false);
  let error=$state('');
  let success=$state('');
  let daily=$derived(copies.filter(c=>c.kind==='daily'));
  let protective=$derived(copies.filter(c=>c.kind!=='daily'));
  let totalActive=$derived(pending?.preview.classes.reduce((n,c)=>n+c.active,0)??0);
  let totalRetired=$derived(pending?.preview.classes.reduce((n,c)=>n+c.retired,0)??0);
  const titleOf=(c:BackupInfo)=>c.kind==='daily'?'Sauvegarde quotidienne':c.kind==='migration'?'Avant mise à jour':'Avant restauration';
  const dateOf=(date:string)=>new Intl.DateTimeFormat('fr-FR',{dateStyle:'medium',timeStyle:'short'}).format(new Date(date));
  const sizeOf=(size:number)=>size>=1048576?`${(size/1048576).toLocaleString('fr-FR',{maximumFractionDigits:1})} Mio`:`${Math.ceil(size/1024)} Kio`;
  function setBusy(value:boolean){busy=value;onBusyChange(value);}
  function errText(e:unknown){return e instanceof Error?e.message:String(e);}
  async function refresh(){copies=await invoke<BackupInfo[]>('list_backups');}
  onMount(()=>{
    registerLeave(()=>{
      if(busy){error='Attends la fin de l’opération avant de quitter les paramètres.';return false;}
      if(pending&&!window.confirm('Abandonner la restauration préparée ?'))return false;
      return true;
    });
    refresh().catch(e=>{error=errText(e);}).finally(()=>loading=false);
    return ()=>{registerLeave(null);onBusyChange(false);void invoke('cancel_restore').catch(()=>{});};
  });
  async function perform<T>(action:()=>Promise<T>,finished:(value:T)=>void|Promise<void>){
    if(busy)return;
    setBusy(true);error='';success='';
    try{const value=await action();await finished(value);}
    catch(e){error=errText(e);}
    finally{setBusy(false);}
  }
  async function exportBackup(){
    await perform(()=>invoke<string|null>('export_backup'),name=>{
      if(name){success='Sauvegarde créée : '+name;report('Sauvegarde externe créée',false);}
    });
  }
  async function previewExternal(){
    pending=null;acknowledged=false;
    await perform(()=>invoke<Ticket|null>('preview_external_backup'),value=>{pending=value;});
  }
  async function previewLocal(id:string){
    pending=null;acknowledged=false;
    await perform(()=>invoke<Ticket>('preview_local_backup',{id}),value=>{pending=value;});
  }
  async function cancel(){
    await perform(()=>invoke('cancel_restore'),()=>{pending=null;acknowledged=false;});
  }
  async function restore(){
    if(!pending||!acknowledged)return;
    const ticket=pending.ticket;
    await perform(()=>invoke<RestoreResult>('restore_backup',{ticket}),async result=>{
      pending=null;acknowledged=false;
      onRestore(result.dark);
      success='Restauration réussie. Une copie de sécurité de l’état précédent a été conservée.';
      report(result.warning??'Données restaurées et enregistrées localement',!!result.warning);
      if(result.warning)error=result.warning;
      try{await refresh();}catch(e){error=(error?error+' ':'')+'Impossible d’actualiser la liste des sauvegardes.';}
    });
  }
</script>

<section class="backup-panel" aria-label="Sauvegardes">
  <h2>Sauvegardes</h2>
  {#if error}<p class="feedback error" role="alert">{error}</p>{/if}
  {#if success}<p class="feedback success" role="status">{success}</p>{/if}
  <div class="summary">
    {#if loading}<p>Chargement…</p>
    {:else if daily.length}<p>Dernière sauvegarde quotidienne : <strong>{dateOf(daily[0].modified)}</strong></p>
    {:else}<p>Aucune sauvegarde quotidienne enregistrée.</p>{/if}
    <p class="muted small">Les sept derniers jours où des modifications ont été enregistrées sont conservés. Une copie sur un autre support protège aussi contre une panne de l’ordinateur.</p>
  </div>
  <div class="actions">
    <button class="primary" disabled={busy||loading||pending!==null} onclick={exportBackup}>Créer une sauvegarde externe</button>
    <button disabled={busy||loading||pending!==null} onclick={previewExternal}>Ouvrir une sauvegarde externe</button>
  </div>
  <p class="muted small">Les fichiers .plcbackup contiennent les données des élèves. Ils ne sont pas chiffrés : conserve-les dans un emplacement approprié.</p>
  {#if pending}
    <div class="preview" aria-label="Aperçu de la sauvegarde">
      <h3>Aperçu de la sauvegarde</h3>
      <p class="source">{pending.preview.source}</p>
      <div class="counts">
        <div><strong>{pending.preview.classes.length}</strong><span>Classes</span></div>
        <div><strong>{totalActive}</strong><span>Élèves actifs</span></div>
        <div><strong>{totalRetired}</strong><span>Élèves retirés</span></div>
        <div><strong>{pending.preview.groups}</strong><span>Groupes</span></div>
        <div><strong>{pending.preview.relations}</strong><span>Relations</span></div>
        <div><strong>{pending.preview.rooms??0}</strong><span>Salles</span></div>
        <div><strong>{pending.preview.plans??0}</strong><span>Plans</span></div>
      </div>
      {#if pending.preview.classes.length}
        <div class="preview-table"><table><thead><tr><th>Classe</th><th>Actifs</th><th>Retirés</th></tr></thead><tbody>
          {#each pending.preview.classes as c}<tr><td>{c.name}</td><td>{c.active}</td><td>{c.retired}</td></tr>{/each}
        </tbody></table></div>
      {/if}
      <p class="small muted">Intégrité et compatibilité vérifiées. Format de la sauvegarde : version {pending.preview.schemaVersion}.</p>
      <p class="warning">La restauration remplace toutes les données et les réglages actuels. Aucune fusion n’est effectuée. Une copie de sécurité sera créée avant le remplacement.</p>
      <label class="confirm"><input type="checkbox" bind:checked={acknowledged} disabled={busy}/> Je souhaite remplacer les données actuelles par cette sauvegarde.</label>
      <div class="actions">
        <button disabled={busy} onclick={cancel}>Annuler</button>
        <button class="danger" disabled={busy||!acknowledged} onclick={restore}>{busy?'Restauration…':'Restaurer cette sauvegarde'}</button>
      </div>
    </div>
  {/if}
  {#if daily.length}
    <h3>Copies quotidiennes</h3>
    <div class="backup-list">
      {#each daily as c (c.id)}
        <div class="backup-row"><div><strong>{dateOf(c.modified)}</strong><p class="small muted">{sizeOf(c.size)}</p></div><button class="compact" disabled={busy||pending!==null} aria-label={'Examiner '+c.id} onclick={()=>previewLocal(c.id)}>Examiner</button></div>
      {/each}
    </div>
  {/if}
  {#if protective.length}
    <details>
      <summary>Copies de sécurité ({protective.length})</summary>
      <div class="backup-list">
        {#each protective as c (c.id)}
          <div class="backup-row"><div><strong>{titleOf(c)}</strong><p class="small muted">{dateOf(c.modified)} · {sizeOf(c.size)}</p></div><button class="compact" disabled={busy||pending!==null} aria-label={'Examiner '+c.id} onclick={()=>previewLocal(c.id)}>Examiner</button></div>
        {/each}
      </div>
    </details>
  {/if}
  {#if busy&&!pending}<p class="small muted" role="status">Opération en cours…</p>{/if}
</section>
<style>
  .backup-panel{border-top:1px solid var(--line);border-bottom:1px solid var(--line);padding:24px 0;margin-bottom:24px}
  h2{font-size:17px;margin:0 0 12px}h3{font-size:15px;margin:18px 0 8px}p{margin:0 0 8px}.small{font-size:12px}.muted{color:var(--muted)}
  .summary{padding:10px 12px;background:var(--bg);border:1px solid var(--line);border-radius:8px;margin-bottom:12px}
  .summary p:last-child{margin-bottom:0}
  .actions{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0}
  button{font:inherit;color:var(--fg);border:1px solid var(--line);border-radius:8px;background:var(--surface);padding:8px 12px;cursor:pointer;font-size:13px}
  button:focus-visible,input:focus-visible,summary:focus-visible{outline:2px solid var(--accent);outline-offset:3px}
  button:disabled{opacity:.5;cursor:default}
  .primary{background:#465e80;color:white;border-color:#465e80;font-weight:600}.danger{background:#a33d39;color:white;border-color:#a33d39;font-weight:600}
  .feedback{border:1px solid var(--line);border-left:3px solid #a34a3b;background:var(--bg);padding:9px 12px;border-radius:6px;overflow-wrap:anywhere}
  .success{border-left-color:#3c835f}
  .backup-list{display:grid;gap:6px}
  .backup-row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 10px;border:1px solid var(--line);border-radius:6px}
  .backup-row p{margin:0}
  .compact{padding:5px 8px;font-size:12px}
  details{margin-top:16px}summary{cursor:pointer;color:var(--accent);font-weight:600;font-size:13px;margin-bottom:8px}
  .preview{border:1px solid var(--accent);background:var(--bg);border-radius:8px;padding:14px;margin:14px 0}
  .preview h3{margin-top:0}.source{font-size:12px;overflow-wrap:anywhere;color:var(--muted)}
  .counts{display:grid;grid-template-columns:repeat(auto-fit,minmax(78px,1fr));gap:5px;margin:12px 0}
  .counts>div{background:var(--surface);padding:8px;border:1px solid var(--line);border-radius:6px;display:grid;gap:2px}
  .counts strong{font-size:20px}.counts span{font-size:11px;color:var(--muted)}
  .preview-table{max-height:180px;overflow:auto;margin:8px 0}
  table{width:100%;border-collapse:collapse;font-size:12px}th,td{text-align:left;padding:5px 7px;border-bottom:1px solid var(--line)}th{background:var(--soft);position:sticky;top:0}
  .warning{border-left:3px solid #b75a48;padding:6px 10px;font-size:13px;font-weight:600}
  .confirm{display:flex;align-items:flex-start;gap:8px;font-size:13px}.confirm input{margin-top:4px}
</style>
