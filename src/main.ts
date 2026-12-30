import { mount } from 'svelte';
import App from './App.svelte';
import Projection from './Projection.svelte';
import {getCurrentWindow} from '@tauri-apps/api/window';
let projected=location.hash==='#projection';
try{projected=projected||getCurrentWindow().label==='projection';}catch{/* browser test harness */}
mount(projected?Projection:App,{target:document.getElementById('app')!});
