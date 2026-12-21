<script lang="ts">
import { invoke } from '@tauri-apps/api/core';
import { onMount } from 'svelte';
let page=$state('');
let dark=$state(false);
let status=$state('Initialisation…');
onMount(async()=>{try{dark=await invoke<boolean>('read_theme');status='Stockage local prêt';}catch{status='Stockage local indisponible';}});
async function theme(){try{await invoke('write_theme',{dark:!dark});dark=!dark;}catch{status='Impossible d’enregistrer le thème';}}
</script>
<main class:dark>
<header><button onclick={()=>page=''}>Plans de classe</button><button aria-label="Paramètres" onclick={()=>page='Paramètres'}>⚙</button></header>
{#if !page}
<section><h1>Plans de classe</h1><p>Vos plans de classe en quelques clics</p><div class="tiles">{#each ['Mes classes','Mes salles','Mes plans de classe'] as item}<button onclick={()=>page=item}>{item}</button>{/each}</div></section>
{:else}
<section><h1>{page}</h1>{#if page==='Paramètres'}<button onclick={theme}>Thème {dark?'clair':'sombre'}</button>{:else}<p>Cette fonctionnalité sera disponible dans une prochaine version.</p>{/if}<p><button onclick={()=>page=''}>Retour à l’accueil</button></p></section>
{/if}
<footer>{status} · Version 0.1.0 — développement</footer>
</main>
<style>
:global(body){margin:0;font-family:system-ui,sans-serif}main{--bg:#f3f5f8;--fg:#293b53;--panel:#e1e7ef;min-height:100vh;background:var(--bg);color:var(--fg);display:flex;flex-direction:column}main.dark{--bg:#202733;--fg:#e2e8f0;--panel:#2c3747}header{display:flex;justify-content:space-between;padding:20px 30px}button{font:inherit;color:inherit;background:var(--panel);border:1px solid #8799af;border-radius:12px;padding:12px;cursor:pointer}section{text-align:center;margin:auto;width:min(90%,900px)}h1{font-size:36px}.tiles{display:grid;grid-template-columns:repeat(3,1fr);gap:20px;margin:40px 0}.tiles button{min-height:150px;font-size:20px;font-weight:600}footer{text-align:center;padding:20px;font-size:12px}@media(max-width:600px){.tiles{grid-template-columns:1fr}}
</style>