<script lang="ts">
  import {onMount} from 'svelte';
  import {invoke} from '@tauri-apps/api/core';
  import {svg,type Scene} from './documents';
  let scene=$state<Scene|null>(null);
  let live=true;
  async function refresh(){try{const next=await invoke<Scene|null>('read_projection');if(live)scene=next;}catch{if(live)scene=null;}}
  onMount(()=>{void refresh();const timer=setInterval(refresh,600);return ()=>{live=false;clearInterval(timer);};});
  function keys(e:KeyboardEvent){if(e.key==='Escape'){e.preventDefault();void invoke('close_projection');}}
</script>
<svelte:window onkeydown={keys}/>
<div class="projected">{#if scene}{@html svg(scene)}{/if}</div>
<style>
  .projected{position:fixed;inset:0;background:#fff;display:flex;align-items:center;justify-content:center;overflow:hidden;padding:1vh 1vw}.projected :global(svg){max-width:100%;max-height:100%;width:100%;height:100%;object-fit:contain}
</style>
