<script lang="ts">
  import {invoke} from '@tauri-apps/api/core';
  import {onMount,tick} from 'svelte';
  import {type DocumentSource,type Preferences,makeScene,pagesFor,projectionScene,readPreferences,suggestedName,svg} from './documents';
  import {makePng,printPages} from './document-output';
  let {sources,close,onBusyChange}:{sources:DocumentSource[];close:()=>void;onBusyChange:(value:boolean)=>void}=$props();
  let heading=$state<HTMLHeadingElement>();
  function setBusy(value:boolean){busy=value;onBusyChange(value);}
  let prefs=$state<Preferences>(readPreferences()),chosen=$state<number[]>([]),confidential=$state(false),busy=$state(false),message=$state(''),failed=$state(false);
  onMount(async()=>{chosen=sources.map(s=>s.plan.id);await tick();heading?.focus();});
  let selected=$derived(sources.filter(s=>chosen.includes(s.plan.id)));
  let scenes=$derived(selected.map(s=>makeScene(s,prefs,confidential)));
  let pages=$derived(pagesFor(scenes,{...prefs,perPage:sources.length===1?1:prefs.perPage}));
  let small=$derived(pages.some(p=>p.minNameSize<7));
  let incomplete=$derived(selected.some(s=>!s.plan.validatedAt||s.plan.entries.some(e=>e.seatKey===null)));
  $effect(()=>{try{localStorage.setItem('pdc-documents',JSON.stringify(prefs));}catch{/* optional non-sensitive settings */}});
  function toggle(id:number,value:boolean){chosen=value?[...chosen,id]:chosen.filter(x=>x!==id);}
  function feedback(value:string,error=false){message=value;failed=error;}
  async function exportFile(format:'pdf'|'png'){
    if(busy||!pages.length||(format==='png'&&pages.length!==1))return;
    if(confidential&&!window.confirm('Ce document contient des caractéristiques pédagogiques. L’enregistrer comme document confidentiel ?'))return;
    setBusy(true);feedback('Préparation du fichier…');
    try{
      const data=format==='pdf'?await (await import('./document-pdf')).makePdf(pages):await makePng(pages[0]);
      const name=await invoke<string|null>('export_document',{format,suggestion:suggestedName(selected,format),bytes:Array.from(data)});
      feedback(name?'Fichier enregistré : '+name:'Export annulé.');
    }catch(e){feedback(e instanceof Error?e.message:String(e),true);}finally{setBusy(false);}
  }
  function print(){
    if(!pages.length||busy)return;
    if(confidential&&!window.confirm('Imprimer ce document confidentiel à usage enseignant ?'))return;
    try{printPages(pages);feedback('Vérifie les paramètres dans la boîte d’impression du système.');}catch(e){feedback(String(e),true);}
  }
  async function project(){
    if(selected.length!==1||busy)return;
    setBusy(true);
    try{await invoke('open_projection',{scene:projectionScene(selected[0],{...prefs,view:projectionView})});feedback('Projection ouverte ou actualisée. Échap ferme la fenêtre de projection.');}
    catch(e){feedback(String(e),true);}finally{setBusy(false);}
  }
  let projectionView=$state<'pupil'|'teacher'>('pupil');
</script>
<section class="document-panel" aria-label="Impression et export">
  <div class="top"><h2 bind:this={heading} tabindex="-1">Impression et export</h2><button disabled={busy} onclick={close}>Fermer</button></div>
  {#if sources.length>1}
    <fieldset><legend>Plans à sélectionner</legend><div class="list">
    {#each sources as s (s.plan.id)}<label><input type="checkbox" checked={chosen.includes(s.plan.id)} onchange={e=>toggle(s.plan.id,e.currentTarget.checked)}/> {s.className} · {s.groupName?s.groupName+' · ':''}{s.roomName} · {s.plan.name}</label>{/each}
    </div></fieldset>
  {/if}
  <div class="options">
    <label>Vue imprimée <select bind:value={prefs.view}><option value="teacher">Professeur</option><option value="pupil">Élèves</option></select></label>
    <label>Papier <select bind:value={prefs.paper} disabled={sources.length>1&&prefs.perPage!==1}><option>A5</option><option>A4</option><option>A3</option></select></label>
    <label>Orientation <select bind:value={prefs.orientation}><option value="auto">Automatique</option><option value="portrait">Portrait</option><option value="landscape">Paysage</option></select></label>
    <label>Noms <select bind:value={prefs.names}><option value="first">Prénom</option><option value="initial">Prénom + initiale</option><option value="full">Prénom + nom</option><option value="lastFirst">Nom + prénom</option></select></label>
    {#if sources.length>1}<label>Plans par feuille <select bind:value={prefs.perPage}><option value={1}>1</option><option value={2}>2 (A4)</option><option value={4}>4 (A4)</option></select></label>{/if}
    <label class="check"><input type="checkbox" bind:checked={prefs.color}/> Couleur</label>
    <label class="check"><input type="checkbox" bind:checked={prefs.date}/> Date de validation</label>
    <label class="check"><input type="checkbox" bind:checked={prefs.count}/> Effectif placé</label>
  </div>
  <label class="conf"><input type="checkbox" bind:checked={confidential}/> Inclure les caractéristiques (document confidentiel — usage enseignant)</label>
  {#if incomplete}<p class="warn">Un plan est un brouillon ou comporte des élèves non placés. Seules les places occupées apparaissent.</p>{/if}
  {#if small}<p class="warn">Certains noms risquent d’être petits. Choisis moins de plans par feuille, un papier plus grand ou des noms plus courts.</p>{/if}
  {#if !pages.length}<p>Sélectionne au moins un plan.</p>{/if}
  <div class="actions">
    <button class="primary" disabled={busy||!pages.length} onclick={print}>Imprimer</button>
    <button disabled={busy||!pages.length} onclick={()=>exportFile('pdf')}>Exporter PDF</button>
    <button disabled={busy||pages.length!==1} onclick={()=>exportFile('png')}>Exporter PNG</button>
    {#if pages.length>1}<small>Le PNG est disponible pour une seule feuille.</small>{/if}
  </div>
  <div class="projection"><label>Vue projetée <select bind:value={projectionView}><option value="pupil">Élèves</option><option value="teacher">Professeur</option></select></label><button disabled={busy||selected.length!==1} onclick={project}>Projeter / actualiser</button><small>Noms seuls, indépendamment de l’impression. Écran secondaire si disponible.</small></div>
  {#if message}<p class={{warn:failed}} role={failed?'alert':'status'}>{message}</p>{/if}
  <div class="previews" aria-label="Aperçu des pages">
    {#each pages as p,i}<div class="sheet"><span>Page {i+1} / {pages.length}</span>{@html svg(p)}</div>{/each}
  </div>
</section>
<style>
  .document-panel{padding:14px;border:1px solid var(--line);border-radius:10px;background:var(--surface);margin:12px 0}
  .top,.actions,.projection,.options{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.top{justify-content:space-between}.top h2{margin:0;font-size:18px;overflow-wrap:anywhere}.options label,.projection label{min-width:0;max-width:100%}select{max-width:100%}.list label{overflow-wrap:anywhere}.document-panel p{overflow-wrap:anywhere}
  .options{margin:12px 0}.options label:not(.check),.projection label{display:grid;gap:4px}.options .check,.conf{display:flex;align-items:center;gap:5px}.conf{margin:10px 0;font-size:13px}.warn{color:var(--fg);border-left:3px solid #ba8740;padding:7px;background:var(--bg)}.actions{margin:12px 0}.projection{padding:10px 0;border-top:1px solid var(--line)}.projection small{color:var(--muted)}
  button,select{font:inherit;color:inherit;border:1px solid var(--line);border-radius:7px;background:var(--surface);padding:7px 10px}button{cursor:pointer}button:focus-visible,select:focus-visible,input:focus-visible{outline:2px solid var(--accent);outline-offset:2px}button:disabled{opacity:.5;cursor:default}.primary{background:var(--accent);color:var(--bg)}
  .list{max-height:160px;overflow:auto;display:grid;gap:6px}fieldset{min-width:0;border:1px solid var(--line);margin:10px 0;border-radius:6px}.previews{display:grid;grid-template-columns:repeat(auto-fit,minmax(265px,1fr));gap:15px;max-height:650px;overflow:auto}.sheet{min-width:0;display:grid;justify-items:center;gap:4px}.sheet span{font-size:12px;color:var(--muted)}.sheet :global(svg){width:100%;height:auto;max-width:520px;box-shadow:0 1px 5px #0003;border:1px solid #aaa}
</style>
