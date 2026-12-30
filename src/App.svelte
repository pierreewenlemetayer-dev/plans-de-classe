<script lang="ts">
  import { invoke } from '@tauri-apps/api/core';
  import { getCurrentWindow } from '@tauri-apps/api/window';
  import { onMount, tick } from 'svelte';
  import logo from './assets/logo.png';
  import Classes from './Classes.svelte';
  import Backups from './Backups.svelte';
  import Rooms from './Rooms.svelte';
  import Plans from './Plans.svelte';
  import Recovery from './Recovery.svelte';
  import type {StartupStatus} from './recovery';

  const pages = ['Mes classes', 'Mes salles', 'Mes plans de classe'] as const;
  type Page = '' | typeof pages[number] | 'Paramètres';
  let page = $state<Page>('');
  let dark = $state(false);
  let ready = $state(false);
  let startupIssue=$state<StartupStatus|null>(null);
  let busy = $state(false);
  let backupBusy = $state(false);
  let status = $state('Initialisation du stockage…');
  let error = $state(false);
  let heading = $state<HTMLHeadingElement>();
  let pageScroll = $state<HTMLDivElement>();
  let leaveGuard: (()=>boolean)|null = null;
  function registerLeave(guard: (()=>boolean)|null) { leaveGuard=guard; }
  function canLeave(){
    if(busy){status='Attends la fin de l’enregistrement du réglage.';error=true;return false;}
    return !leaveGuard||leaveGuard();
  }
  onMount(()=>{
    let disposed=false,unlisten:(()=>void)|undefined;
    try{
      const current=getCurrentWindow();
      if(current.label==='main'){
        void current.onCloseRequested(event=>{
          if(!canLeave())event.preventDefault();
        }).then(stop=>{if(disposed)stop();else unlisten=stop;}).catch(e=>console.warn('Protection de fermeture indisponible',e));
      }
    }catch{/* Tests dans le navigateur, sans fenêtre native. */}
    return ()=>{disposed=true;unlisten?.();};
  });
  onMount(async () => {
    try {
      finishStartup(await invoke<boolean>('read_theme'));
    } catch {
      error = true;
      status = 'Stockage local indisponible';
      try{
        const result=await invoke<StartupStatus>('recovery_status');
        if(result.ready)finishStartup(result.dark);
        else startupIssue=result;
      }catch(e){startupIssue={ready:false,dark:false,canRecover:false,message:'Impossible de lire l’état du stockage. Vérifie les droits d’accès et réessaie.'};}
    }
  });
  function finishStartup(value:boolean){dark=value;ready=true;startupIssue=null;page='';error=false;status='Données enregistrées localement';}
  function report(message: string, failed: boolean) { status=message; error=failed; }
  async function navigate(next: Page) {
    if(!ready||next===page||!canLeave())return;
    page = next;
    await tick();
    pageScroll?.scrollTo({top:0,left:0});
    heading?.focus({preventScroll:true});
  }
  async function setTheme(value: boolean) {
    if (!ready || busy || backupBusy || value === dark) return;
    busy = true;
    error = false;
    status = 'Enregistrement en cours…';
    try {
      const warning = await invoke<string | null>('write_theme', { dark: value });
      dark = value;
      error = warning !== null;
      status = warning ?? 'Données enregistrées localement';
    } catch {
      error = true;
      status = 'Impossible d’enregistrer le réglage';
    } finally { busy = false; }
  }
</script>

<main class={{ dark }}>
  <header>
    <button class="brand" onclick={() => navigate('')} title="Accueil">
      <img src={logo} alt="" width="34" height="34" />
      <span>Plans de classe</span>
    </button>
    {#if ready}<button class="gear" aria-label="Paramètres" title="Paramètres" onclick={() => navigate('Paramètres')}><svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 2h4l.7 2.8 1.6.7 2.5-1.5 2.8 2.8-1.5 2.5.7 1.6 2.8.7v.8l-2.8.7-.7 1.6 1.5 2.5-2.8 2.8-2.5-1.5-1.6.7L14 22h-4l-.7-2.8-1.6-.7L5.2 20 2.4 17.2l1.5-2.5-.7-1.6-2.8-.7v-.8l2.8-.7.7-1.6L2.4 6.8 5.2 4l2.5 1.5 1.6-.7z" transform="translate(1.2 1.2) scale(.9)"/><circle cx="12" cy="12" r="3.3"/></svg></button>{/if}
  </header>
  <div class="page-scroll" bind:this={pageScroll}>
  {#if startupIssue}<Recovery initial={startupIssue} onReady={finishStartup} {registerLeave}/>
  {:else if !ready}<section class="home"><h1>Plans de classe</h1><p role="status">Vérification des données locales…</p></section>
  {:else if page === ''}
    <section class="home">
      <h1 bind:this={heading} tabindex="-1">Plans de classe</h1>
      <p class="subtitle">Vos plans de classe en quelques clics</p>
      <div class="tiles">
        {#each pages as item, i}
          <button class="tile" onclick={() => navigate(item)}>
            <span class="tile-icon" aria-hidden="true">
              {#if i === 0}
                <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><circle cx="18" cy="15" r="6"/><path d="M6 38v-4a12 12 0 0 1 24 0v4M32 10a6 6 0 0 1 0 12m3 5a10 10 0 0 1 7 11"/></svg>
              {:else if i === 1}
                <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"><rect x="7" y="12" width="34" height="15" rx="3"/><path d="M12 27v11m24-11v11M24 12v15"/><rect x="15" y="31" width="7" height="7" rx="2"/><rect x="26" y="31" width="7" height="7" rx="2"/></svg>
              {:else}
                <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"><path d="M13 7h22"/><rect x="6" y="14" width="15" height="10" rx="2"/><rect x="27" y="14" width="15" height="10" rx="2"/><rect x="6" y="30" width="15" height="10" rx="2"/><rect x="27" y="30" width="15" height="10" rx="2"/></svg>
              {/if}
            </span>
            <span>{item}</span>
          </button>
        {/each}
      </div>
    </section>
  {:else}
    <section class={["inner", (page==="Mes classes"||page==="Mes salles"||page==="Mes plans de classe")&&"wide",(page==="Mes salles"||page==="Mes plans de classe")&&"room-page"]}>
      <button class="back" onclick={() => navigate('')}>← Accueil</button>
      <h1 bind:this={heading} tabindex="-1">{page}</h1>
      {#if page === 'Paramètres'}
        <div class="panel">
          <h2>Affichage</h2>
          <div class="setting-row"><span>Thème</span><div class="segment">
            <button disabled={!ready || busy || backupBusy} aria-pressed={!dark} onclick={() => setTheme(false)}>Clair</button>
            <button disabled={!ready || busy || backupBusy} aria-pressed={dark} onclick={() => setTheme(true)}>Sombre</button>
          </div></div>
          {#if ready}<Backups {report} {registerLeave} onRestore={value=>dark=value} onBusyChange={value=>backupBusy=value}/>{/if}
          <h2>À propos</h2>
          <p>Version 0.14.0 — version de test</p>
        </div>
      {:else if page === 'Mes classes'}
        {#if ready}<Classes {report} {registerLeave}/>{:else}<div class="panel">Stockage local indisponible.</div>{/if}
      {:else if page === 'Mes salles'}
        {#if ready}<Rooms {report} {registerLeave}/>{:else}<div class="panel">Stockage local indisponible.</div>{/if}
      {:else}
        {#if ready}<Plans {report} {registerLeave}/>{:else}<div class="panel">Stockage local indisponible.</div>{/if}
      {/if}
    </section>
  {/if}
  </div>
  <footer><span class={{ error }} role="status" title={status}>{status}</span><span>Version 0.14.0</span></footer>
</main>
<style>
  :global(*){box-sizing:border-box}
  :global(body){margin:0;font:15px/1.5 system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
  main{--bg:#f3f5f8;--fg:#293b53;--muted:#60748a;--surface:#fff;--line:#d6dee9;--soft:#e1e7ef;--accent:#465e80;--danger-text:#9b3028;height:100vh;height:100dvh;background:var(--bg);color:var(--fg);display:flex;flex-direction:column;overflow:hidden}
  main.dark{--bg:#202733;--fg:#e2e8f0;--muted:#a9b8cb;--surface:#2c3747;--line:#435167;--soft:#39495f;--accent:#b9cce6;--danger-text:#ffc0b7;color-scheme:dark}
  header{flex:none;display:flex;align-items:center;justify-content:space-between;padding:10px 24px;border-bottom:1px solid var(--line)}
  button{font:inherit;color:inherit;cursor:pointer;border:1px solid var(--line);border-radius:8px;background:var(--surface);padding:10px 15px}
  button:focus-visible{outline:3px solid var(--accent);outline-offset:3px}
  button:disabled{opacity:.5;cursor:default}
  .brand,.gear,.back{display:flex;align-items:center;gap:12px;border:0;background:transparent;color:var(--accent);font-weight:600}
  .brand{padding:0}.brand img{border-radius:8px}.gear{padding:6px 9px}
  .page-scroll{flex:1;min-width:0;min-height:0;overflow:auto;display:flex;flex-direction:column;scrollbar-gutter:stable}
  .home{flex:none;text-align:center;margin:auto;width:min(90%,880px);padding:40px 0}
  h1{font-size:clamp(28px,4vw,40px);margin:0;font-weight:650;letter-spacing:-.7px}
  h1:focus{outline:none}
  .subtitle{color:var(--muted);font-size:17px;margin:6px 0 42px}
  .tiles{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:20px}
  .tile{min-height:180px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:20px;padding:24px 12px;border-radius:14px;font-weight:650;font-size:18px;transition:background .15s,border-color .15s}
  .tile:hover{background:var(--soft);border-color:var(--accent)}
  .tile-icon{background:var(--soft);border-radius:13px;width:62px;height:62px;padding:13px;color:var(--accent)}
  .tile-icon svg{width:100%;height:100%}
  .inner{flex:none;min-width:0;margin:22px auto auto;width:min(90%,720px);padding-bottom:32px}
  .inner.wide{width:min(96%,1440px);margin-top:22px}
  .inner.room-page{margin-top:10px;padding-bottom:16px}.room-page h1{font-size:30px}.room-page .back{margin-bottom:5px}
  .back{padding:3px 0;margin-bottom:16px}
  .panel{border:1px solid var(--line);border-radius:12px;padding:26px;margin-top:24px;background:var(--surface)}
  h2{font-size:17px;margin:0 0 12px}.setting-row{display:flex;justify-content:space-between;align-items:center;padding-bottom:24px;margin-bottom:24px;border-bottom:1px solid var(--line)}
  .segment{display:flex;gap:5px}.segment button[aria-pressed=true]{background:var(--accent);color:var(--bg)}
  footer{flex:none;display:flex;justify-content:space-between;align-items:center;gap:12px;padding:8px 24px;font-size:12px;color:var(--muted);border-top:1px solid var(--line);background:var(--surface)}footer span:first-child{min-width:0;overflow-wrap:anywhere;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;line-clamp:2;overflow:hidden}footer span:last-child{white-space:nowrap}
  .error{color:var(--danger-text)}
  @media(max-width:650px){header,footer{padding:8px 14px}.inner{margin-top:12px}.inner.wide{margin-top:10px}.back{margin-bottom:5px}.panel{padding:16px}.subtitle{margin-bottom:22px}.tiles{gap:10px}.tile{min-height:144px;font-size:15px;padding:10px}.tile-icon{width:48px;height:48px;padding:9px}}
  @media(prefers-reduced-motion:reduce){.tile{transition:none}}
</style>
