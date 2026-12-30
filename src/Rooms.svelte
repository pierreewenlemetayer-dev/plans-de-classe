<script lang="ts">
  import {invoke} from '@tauri-apps/api/core';
  import {onMount} from 'svelte';
  import type {Mutation} from './roster';
  import {type Room,type Layout,type Item,type Kind,type Zone,type EffectiveZone,type Template,kinds,zones,templates,size,makeTemplate,copyLayout,capacity,totalSeats,effectiveZones,seatPoint,overlapIds,warnings,moveSelection,rotateSelection,addFurniture,duplicateSelection,resizeLayout,spatialSeats,neighborhoodOf,neighborhoodLabels,partnerKeys,type Neighborhood} from './rooms';
  let {report,registerLeave}:{report:(message:string,error:boolean)=>void;registerLeave:(guard:(()=>boolean)|null)=>void}=$props();
  let rooms=$state<Room[]>([]);
  let activeId=$state<number|null>(null);
  let current=$derived(rooms.find(r=>r.id===activeId));
  let preview=$state<Layout|null>(null);
  let layout=$derived(preview??current?.layout);
  let ids=$state<number[]>([]);
  let selected=$derived(layout?.items.filter(i=>ids.includes(i.id))??[]);
  let zoneMap=$derived(layout?effectiveZones(layout):new Map<string,EffectiveZone>());
  let collisions=$derived(layout?overlapIds(layout):new Set<number>());
  let messages=$derived(layout?warnings(layout):[]);
  let loading=$state(true);
  let pending=$state(false);
  let error=$state('');
  let form=$state<'create'|'duplicate'|'rename'|null>(null);
  let name=$state('');
  let template=$state<Template>('doubleRows');
  let rows=$state(5);
  let columns=$state(3);
  let canvas=$state<HTMLDivElement>();
  let dimensions=$state(false);
  let width=$state(34);let height=$state(30);
  let grid=$state(true);
  let showZones=$state(true);
  let reference=$state<string|null>(null);
  let physicalSeats=$derived(layout?spatialSeats(layout):[]);
  let inspected=$derived(physicalSeats.find(s=>s.key===reference));
  let nearby=$derived(layout&&inspected?neighborhoodOf(layout,inspected.key):new Map<string,Neighborhood>());
  let partners=$derived(layout?partnerKeys(layout):new Map<string,string>());
  const neighborCode:Record<Neighborhood,string>={sameTable:'B',immediate:'I',distant:'P',far:'É'};
  function relationLabel(key:string){return inspected&&key===inspected.key?'Place de référence':nearby.has(key)?neighborhoodLabels[nearby.get(key)!]:'';}
  function stepHistory(redo:boolean){
    if(!current||pending||drag||form||dimensions||!(redo?current.canRedo:current.canUndo))return;
    void mutate<Room>('step_room_history',{id:current.id,redo},room=>{
      put(room);ids=ids.filter(id=>room.layout.items.some(i=>i.id===id));reference=null;
    });
  }
  function globalKeys(e:KeyboardEvent){
    if(!(e.ctrlKey||e.metaKey)||e.altKey||e.key.toLowerCase()!=='z')return;
    const target=e.target as HTMLElement|null;
    if(target?.closest('input,textarea,select,[contenteditable="true"]'))return;
    e.preventDefault();stepHistory(e.shiftKey);
  }
  function seatLabel(i:Item,index:number){
    const key=i.id+':'+index,s=i.seats[index];
    if(s.blocked)return '×';
    if(inspected)return key===inspected.key?'•':nearby.has(key)?neighborCode[nearby.get(key)!]:'';
    return ids.includes(i.id)?String(index+1):showZones?zoneCode(zoneMap.get(key)??'rest'):'';
  }
  let drag:{pointer:number;startX:number;startY:number;original:Layout;ids:number[];scaleX:number;scaleY:number;moved:boolean}|null=null;
  const collator=new Intl.Collator('fr',{numeric:true,sensitivity:'base'});
  const errorText=(e:unknown)=>e instanceof Error?e.message:String(e);
  const sortRooms=(rs:Room[])=>[...rs].sort((a,b)=>collator.compare(a.name,b.name));
  onMount(()=>{
    registerLeave(()=>{
      if(pending||drag){error='Attends la fin de la modification avant de quitter cette rubrique.';return false;}
      if(form!==null||dimensions)return window.confirm('Abandonner la saisie non validée ?');
      return true;
    });
    invoke<Room[]>('list_rooms').then(rs=>{rooms=sortRooms(rs);activeId=rooms[0]?.id??null;}).catch(e=>{error=errorText(e);report('Impossible de lire les salles',true);}).finally(()=>loading=false);
    return ()=>registerLeave(null);
  });
  function choose(id:number){
    if(pending||drag||activeId===id)return;
    if((form||dimensions)&&!window.confirm('Abandonner la saisie non validée ?'))return;
    activeId=id;ids=[];reference=null;preview=null;form=null;dimensions=false;error='';
  }
  async function mutate<T>(command:string,args:Record<string,unknown>,apply:(value:T)=>void){
    if(pending)return;
    pending=true;error='';report('Enregistrement en cours…',false);
    try{
      const result=await invoke<Mutation<T>>(command,args);
      apply(result.value);
      if(result.warning)error=result.warning;
      report(result.warning??'Données enregistrées localement',!!result.warning);
    }catch(e){error=errorText(e);report('Modification non enregistrée',true);}
    finally{pending=false;preview=null;}
  }
  function put(room:Room){rooms=sortRooms(rooms.filter(r=>r.id!==room.id).concat(room));activeId=room.id;}
  function openForm(kind:'create'|'duplicate'|'rename'){
    if(pending||drag)return;
    if(form&&form!==kind&&!window.confirm('Abandonner la saisie non validée ?'))return;
    dimensions=false;form=kind;error='';
    if(kind==='create'){name='';template='doubleRows';rows=5;columns=3;}
    else if(kind==='rename')name=current?.name??'';
    else {
      const base=(current?.name??'Salle')+' – copie';
      name=base;let n=2;while(rooms.some(r=>r.name.toLowerCase()===name.toLowerCase()))name=base+' '+n++;
    }
  }
  function submitRoom(e:SubmitEvent){
    e.preventDefault();if(!form||!name.trim()||pending)return;
    const label=name.trim();
    if(form==='rename'&&current){
      void mutate<Room>('save_room',{id:current.id,name:label,layout:copyLayout(current.layout)},room=>{put(room);form=null;});
    }else{
      const l=form==='duplicate'&&current?copyLayout(current.layout):makeTemplate(template,rows,columns);
      void mutate<Room>('create_room',{name:label,layout:l},room=>{put(room);ids=[];reference=null;form=null;});
    }
  }
  function deleteRoom(){
    if(!current||pending||drag)return;
    const id=current.id;
    if(!window.confirm('Supprimer définitivement la salle « '+current.name+' » ? Les autres salles et les classes seront conservées.'))return;
    void mutate<null>('delete_room',{id},()=>{rooms=rooms.filter(r=>r.id!==id);activeId=rooms[0]?.id??null;ids=[];reference=null;form=null;dimensions=false;});
  }
  function commit(l:Layout,nextIds=ids){
    if(!current||pending)return;
    if(JSON.stringify(l)===JSON.stringify(current.layout)){preview=null;return;}
    const validSelection=nextIds.filter(id=>l.items.some(i=>i.id===id));preview=l;
    void mutate<Room>('save_room',{id:current.id,name:current.name,layout:copyLayout(l)},room=>{put(room);ids=validSelection;if(reference&&!room.layout.items.some(i=>i.seats.some((_,n)=>i.id+':'+n===reference)))reference=null;});
  }
  function add(kind:Kind){
    if(!layout||pending||drag)return;
    const result=addFurniture(layout,kind);if(!result){error='Aucun emplacement libre pour ce mobilier. Agrandis la salle ou déplace les éléments existants.';return;}
    commit(result.layout,result.ids);
  }
  function rotate(){if(layout&&ids.length&&!drag)commit(rotateSelection(layout,ids));}
  function duplicate(){
    if(!layout||!ids.length||pending||drag)return;
    const result=duplicateSelection(layout,ids);if(!result){error='Impossible de placer une copie sans chevauchement. Agrandis la salle ou déplace le mobilier.';return;}
    commit(result.layout,result.ids);
  }
  function remove(){if(layout&&ids.length&&!drag)commit({...layout,items:layout.items.filter(i=>!ids.includes(i.id))},[]);}
  function move(dx:number,dy:number){if(layout&&ids.length&&!drag)commit(moveSelection(layout,ids,dx,dy));}
  function editSeat(item:Item,index:number,change:Partial<Item['seats'][number]>){
    if(!layout||pending||drag)return;
    const l=copyLayout(layout);const i=l.items.find(i=>i.id===item.id);
    if(i){i.seats[index]={...i.seats[index],...change};commit(l);}
  }
  function resize(e:SubmitEvent){
    e.preventDefault();if(!layout||pending)return;
    const l=resizeLayout(layout,width,height);
    if(!l){error='Dimensions invalides ou mobilier hors de la salle. Déplace d’abord les éléments concernés (12 à 80 cases).';return;}
    dimensions=false;commit(l);
  }
  function openDimensions(){
    if(!layout||pending||drag)return;
    if(form&&!window.confirm('Abandonner la saisie non validée ?'))return;
    form=null;dimensions=!dimensions;width=layout.width;height=layout.height;
  }
  function selectItem(id:number,multiple:boolean){
    if(multiple){ids=ids.includes(id)?ids.filter(i=>i!==id):[...ids,id];}
    else if(!ids.includes(id))ids=[id];
  }
  function pointerDown(e:PointerEvent,item:Item){
    if(pending||drag||!layout||!canvas||e.button!==0)return;
    const button=e.currentTarget as HTMLButtonElement;
    if(e.shiftKey||e.ctrlKey||e.metaKey){selectItem(item.id,true);return;}
    selectItem(item.id,false);
    const rect=canvas.getBoundingClientRect();
    drag={pointer:e.pointerId,startX:e.clientX,startY:e.clientY,original:copyLayout(layout),ids:[...ids],scaleX:layout.width/rect.width,scaleY:layout.height/rect.height,moved:false};
    button.setPointerCapture(e.pointerId);
  }
  function pointerMove(e:PointerEvent){
    if(!drag||e.pointerId!==drag.pointer)return;
    const dx=Math.round((e.clientX-drag.startX)*drag.scaleX),dy=Math.round((e.clientY-drag.startY)*drag.scaleY);
    if(dx||dy)drag.moved=true;
    if(drag.moved)preview=moveSelection(drag.original,drag.ids,dx,dy);
  }
  function pointerUp(e:PointerEvent){
    if(!drag||e.pointerId!==drag.pointer)return;
    pointerMove(e);const moved=drag.moved;const next=preview;drag=null;
    if(moved&&next)commit(next);else preview=null;
  }
  function pointerCancel(){drag=null;preview=null;}
  function keyFurniture(e:KeyboardEvent,id:number){
    if(pending||drag)return;
    if(!ids.includes(id))ids=[id];
    const delta:Record<string,[number,number]>={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
    if(delta[e.key]){e.preventDefault();move(...delta[e.key]);}
    else if(e.key==='Delete'||e.key==='Backspace'){e.preventDefault();remove();}
    else if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='d'){e.preventDefault();duplicate();}
    else if(e.key==='Escape'){ids=[];}
  }
  const furnitureStyle=(i:Item,l:Layout)=>{
    const [w,h]=size(i.kind,i.rotation);
    return 'left:'+i.x/l.width*100+'%;top:'+i.y/l.height*100+'%;width:'+w/l.width*100+'%;height:'+h/l.height*100+'%;';
  };
  function seatStyle(i:Item,index:number){
    const [x,y]=seatPoint(i,index),[w,h]=size(i.kind,i.rotation);
    return 'left:'+(x-i.x)/w*100+'%;top:'+(y-i.y)/h*100+'%;width:'+Math.min(82,160/w)+'%;height:'+Math.min(82,160/h)+'%';
  }
  const zoneCode=(z:Zone)=>z==='first'?'1':z==='front'?'A':'';
</script>

<svelte:window onkeydown={globalKeys}/>
<div class="workspace">
  <aside class="sidebar">
    <div class="sidebar-title"><h2>Salles</h2><button class="primary compact" disabled={pending||loading} onclick={()=>openForm('create')}>+ Nouvelle</button></div>
    {#if loading}<p class="muted">Chargement…</p>
    {:else if !rooms.length}<p class="muted small">Aucune salle enregistrée.</p>{/if}
    <nav aria-label="Liste des salles">
      {#each rooms as room (room.id)}
        <button class={['room-link',{active:activeId===room.id}]} title={room.name} aria-current={activeId===room.id?'true':undefined} disabled={pending||loading} onclick={()=>choose(room.id)}>
          <strong>{room.name}</strong><span>{capacity(room.layout)} place{capacity(room.layout)===1?'':'s'} disponible{capacity(room.layout)===1?'':'s'}</span>
        </button>
      {/each}
    </nav>
  </aside>
  <section class="content" aria-label="Éditeur de salles">
    {#if error}<p class="feedback" role="alert">{error}</p>{/if}
    {#if form}
      <form class="room-form" onsubmit={submitRoom}>
        <h2>{form==='create'?'Créer une salle':form==='duplicate'?'Dupliquer la salle':'Renommer la salle'}</h2>
        <label>Nom de la salle<input placeholder="Ex. Salle 204" maxlength="200" required bind:value={name} disabled={pending}/></label>
        {#if form==='create'}
          <label>Configuration de départ<select bind:value={template} disabled={pending}>{#each Object.entries(templates) as [key,label]}<option value={key}>{label}</option>{/each}</select></label>
          {#if template==='doubleRows'||template==='singleRows'}
            <div class="actions">
              <label>Nombre de rangs<input type="number" min="1" max="8" required bind:value={rows} disabled={pending}/></label>
              <label>Tables par rang<input type="number" min="1" max="8" required bind:value={columns} disabled={pending}/></label>
              <span class="muted">{(Number(rows)||0)*(Number(columns)||0)*(template==='doubleRows'?2:1)} places</span>
            </div>
          {/if}
        {/if}
        <div class="actions"><button type="submit" class="primary" disabled={pending||!name.trim()}>{form==='create'?'Créer':form==='duplicate'?'Dupliquer':'Valider'}</button><button type="button" disabled={pending} onclick={()=>form=null}>Annuler</button></div>
      </form>
    {/if}
    {#if !current&&!loading&&!form}
      <div class="empty"><h2>Crée ta première salle</h2><p class="muted">Choisis un modèle ou pars d’une salle vide.</p><button class="primary" onclick={()=>openForm('create')}>Créer une salle</button></div>
    {:else if current&&layout}
      <div class="title-row">
        <div><h2>{current.name}</h2><p class="muted">{capacity(layout)} place{capacity(layout)===1?'':'s'} disponible{capacity(layout)===1?'':'s'} · {totalSeats(layout)-capacity(layout)} bloquée{totalSeats(layout)-capacity(layout)===1?'':'s'}</p></div>
        <div class="actions"><button class="compact" disabled={pending} onclick={()=>openForm('rename')}>Renommer</button><button class="compact" disabled={pending} onclick={()=>openForm('duplicate')}>Dupliquer la salle</button><button class="compact danger" disabled={pending} onclick={deleteRoom}>Supprimer la salle</button></div>
      </div>
      <div class="editor-tools">
        <div class="tools-group"><span class="tool-label">Ajouter</span>{#each Object.entries(kinds) as [key,label]}<button class="compact" disabled={pending} onclick={()=>add(key as Kind)}>+ {label}</button>{/each}</div>
        <div class="tools-group"><span class="tool-label">Édition</span><button class="compact" disabled={pending||!!form||dimensions||!current.canUndo} onclick={()=>stepHistory(false)} title="Ctrl/Cmd+Z">↶ Annuler</button><button class="compact" disabled={pending||!!form||dimensions||!current.canRedo} onclick={()=>stepHistory(true)} title="Ctrl/Cmd+Maj+Z">↷ Rétablir</button><span class="tool-label">Affichage</span><button class="compact" disabled={pending} onclick={openDimensions}>Dimensions</button><label class="check"><input type="checkbox" bind:checked={grid}/> Grille</label><label class="check"><input type="checkbox" bind:checked={showZones}/> Zones</label></div>
      </div>
      {#if dimensions}
        <form class="dimension-form" onsubmit={resize}>
          <label>Largeur (cases)<input type="number" min="12" max="80" required bind:value={width}/></label>
          <label>Profondeur (cases)<input type="number" min="12" max="80" required bind:value={height}/></label>
          <button type="submit" class="primary compact" disabled={pending}>Appliquer</button><button type="button" class="compact" onclick={()=>dimensions=false}>Annuler</button>
        </form>
      {/if}
      <div class="editor-body">
        <div class="drawing">
          <div class="canvas-scroll">
            <div class={['canvas',{grid}]} bind:this={canvas} role="group" aria-label="Disposition de la salle" style={'aspect-ratio:'+layout.width+'/'+layout.height+';min-width:'+Math.max(360,layout.width*12)+'px;max-width:max('+Math.max(360,layout.width*12)+'px,calc((100vh - 385px) * '+layout.width/layout.height+'));background-size:'+100/layout.width+'% '+100/layout.height+'%;'}
              onpointermove={pointerMove} onpointerup={pointerUp} onpointercancel={pointerCancel}>
              {#each layout.items as i (i.id)}
                <button class={['furniture',i.kind,{chosen:ids.includes(i.id),collision:collisions.has(i.id)}]} style={furnitureStyle(i,layout)} aria-label={kinds[i.kind]+' '+i.id} aria-pressed={ids.includes(i.id)} title={kinds[i.kind]+' '+i.id} disabled={pending}
                  onpointerdown={e=>pointerDown(e,i)} onclick={e=>{if(e.detail===0)selectItem(i.id,e.shiftKey||e.ctrlKey||e.metaKey);}} onkeydown={e=>keyFurniture(e,i.id)}>
                  {#if i.seats.length}
                    {#each i.seats as s,index}
                      <span class={['seat',{blocked:s.blocked,reference:inspected?.key===i.id+':'+index},inspected?(nearby.get(i.id+':'+index)??'rest'):showZones?(zoneMap.get(i.id+':'+index)??'rest'):'rest']} style={seatStyle(i,index)} aria-hidden="true" title={'Place '+(index+1)+' · '+(inspected?relationLabel(i.id+':'+index):zones[zoneMap.get(i.id+':'+index)??'rest'])+(s.blocked?' · Bloquée':'')}>{seatLabel(i,index)}</span>
                    {/each}
                  {:else}<span class="furniture-label">{i.kind==='board'?'Tableau':i.kind==='desk'?'Bureau':'Obstacle'}</span>{/if}
                </button>
              {/each}
            </div>
          </div>
          {#if inspected}<div class="legend" aria-label="Légende du voisinage"><span><i class="swatch reference">•</i> Référence</span>{#each Object.entries(neighborhoodLabels) as [key,label]}<span><i class={['swatch',key]}>{neighborCode[key as Neighborhood]}</i> {label}</span>{/each}<span><i class="swatch blocked">×</i> Bloquée</span><button class="compact" onclick={()=>reference=null}>Quitter le voisinage</button></div>
          {:else if showZones}<div class="legend"><span><i class="swatch first">1</i> Premier rang</span><span><i class="swatch front">A</i> Avant</span><span><i class="swatch rest"></i> Reste</span><span><i class="swatch blocked">×</i> Bloquée</span></div>{/if}
          <p class="muted small">Glisse le mobilier pour le déplacer. Maj ou Ctrl/Cmd + clic pour sélectionner plusieurs éléments.</p>
        </div>
        <aside class="inspector">
          <div class="sidebar-title"><h3>{selected.length?selected.length===1?kinds[selected[0].kind]:selected.length+' éléments':'Sélection'}</h3>{#if selected.length}<button class="compact" disabled={pending} aria-label="Désélectionner le mobilier" onclick={()=>ids=[]}>×</button>{/if}</div>
          {#if !selected.length}<p class="small muted">Sélectionne un élément dans le plan.</p>
          {:else}
            <div class="inspector-tools"><button disabled={pending} onclick={rotate}>↻ Tourner</button><button disabled={pending} onclick={duplicate}>Dupliquer</button><button class="danger" disabled={pending} onclick={remove}>Supprimer</button></div>
            <div class="move-tools"><span class="small muted">Déplacer</span><button title="Déplacer à gauche" aria-label="Déplacer à gauche" disabled={pending} onclick={()=>move(-1,0)}>←</button><button title="Déplacer vers le haut" aria-label="Déplacer vers le haut" disabled={pending} onclick={()=>move(0,-1)}>↑</button><button title="Déplacer vers le bas" aria-label="Déplacer vers le bas" disabled={pending} onclick={()=>move(0,1)}>↓</button><button title="Déplacer à droite" aria-label="Déplacer à droite" disabled={pending} onclick={()=>move(1,0)}>→</button></div>
            {#if selected.length===1&&selected[0].seats.length}
              {#each selected[0].seats as s,index}
                <div class="seat-settings"><strong>Place {index+1}</strong><button class="compact" disabled={pending} aria-label={'Voir le voisinage de la place '+(index+1)} aria-pressed={reference===selected[0].id+':'+index} onclick={()=>reference=reference===selected[0].id+':'+index?null:selected[0].id+':'+index}>{reference===selected[0].id+':'+index?'Voisinage affiché':'Voir le voisinage'}</button><label class="check"><input type="checkbox" checked={s.blocked} disabled={pending} onchange={e=>editSeat(selected[0],index,{blocked:e.currentTarget.checked})}/> Bloquée</label>
                  <label>Zone de la place {index+1}<select value={s.zone} disabled={pending} onchange={e=>editSeat(selected[0],index,{zone:e.currentTarget.value as Zone})}>{#each Object.entries(zones) as [key,label]}<option value={key}>{label}</option>{/each}</select></label>
                  {#if s.zone==='auto'}<span class="muted small">Zone calculée : {zones[zoneMap.get(selected[0].id+':'+index)??'rest']}</span>{/if}
                  {#if physicalSeats.find(p=>p.key===selected[0].id+':'+index)?.rank}<span class="muted small">Rang géométrique : {physicalSeats.find(p=>p.key===selected[0].id+':'+index)?.rank}</span>{/if}
                  {#if inspected?.key===selected[0].id+':'+index&&partners.has(inspected.key)}<span class="muted small">Binôme : table {partners.get(inspected.key)?.split(':')[0]}, place {Number(partners.get(inspected.key)?.split(':')[1])+1}</span>{/if}
                </div>
              {/each}
            {/if}
          {/if}
          {#if messages.length}
            <div class="warnings"><h3>Points à vérifier</h3><ul>{#each messages as message}<li>{message}</li>{/each}</ul></div>
          {:else}<p class="ok small">✓ Aucun problème de configuration détecté.</p>{/if}
        </aside>
      </div>
    {/if}
  </section>
</div>

<style>
  .workspace{display:grid;grid-template-columns:190px minmax(0,1fr);gap:16px;margin-top:12px;align-items:start}
  .sidebar,.content,.inspector{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:14px;min-width:0}
  h2,h3,p{margin:0;overflow-wrap:anywhere}.title-row>div{min-width:0;max-width:100%}select,input{max-width:100%}h2{font-size:20px}h3{font-size:15px}.small{font-size:12px}.muted{color:var(--muted)}
  .sidebar-title,.title-row,.actions,.tools-group,.dimension-form,.legend,.move-tools{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
  .sidebar-title,.title-row{justify-content:space-between}.sidebar-title h2{font-size:15px}
  button,input,select{font:inherit;color:var(--fg);border:1px solid var(--line);border-radius:6px;background:var(--surface);padding:8px 10px;min-width:0}
  button{cursor:pointer;white-space:nowrap}button:hover{border-color:var(--accent);background:var(--soft)}button:disabled{opacity:.55;cursor:default}
  button:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
  .primary{background:#465e80;color:white;border-color:#465e80;font-weight:600}.primary:hover{background:#354a66;color:white}.compact{padding:5px 8px;font-size:12px}.danger{border-color:#b75a48}
  nav{display:grid;gap:5px;margin-top:12px}.room-link{display:grid;text-align:left;gap:2px;white-space:normal;overflow-wrap:anywhere}.room-link span{font-size:12px;color:var(--muted)}.room-link.active{background:var(--soft);border-color:var(--accent)}
  .empty{padding:42px 12px;text-align:center}.empty p{margin:8px 0 18px}.room-form{display:grid;gap:12px;background:var(--bg);border:1px solid var(--line);padding:14px;border-radius:8px;margin-bottom:14px;max-width:580px}.room-form label,.dimension-form label,.seat-settings label:not(.check){display:grid;gap:4px;font-size:13px}.room-form input[type=number],.dimension-form input{width:100px}
  .title-row{margin-bottom:12px}.editor-tools{display:grid;gap:8px;padding:10px 0;border-top:1px solid var(--line);border-bottom:1px solid var(--line);margin-bottom:12px}.tool-label{font-size:12px;color:var(--muted);font-weight:600;min-width:55px}.check{display:flex;align-items:center;gap:5px;font-size:12px}.check input{margin:0}
  .dimension-form{background:var(--bg);padding:8px;border-radius:8px;margin:10px 0;align-items:end}.editor-body{display:grid;grid-template-columns:minmax(0,1fr) 220px;gap:12px;align-items:start}.drawing{min-width:0}
  .canvas-scroll{overflow:auto;max-height:68vh;border:1px solid var(--line);border-radius:8px;background:var(--bg)}.canvas{position:relative;width:100%;margin-inline:auto;background-color:var(--surface);isolation:isolate;touch-action:none}.canvas.grid{background-image:linear-gradient(to right,var(--line) 1px,transparent 1px),linear-gradient(to bottom,var(--line) 1px,transparent 1px)}
  .furniture{position:absolute;display:flex;align-items:center;justify-content:center;min-width:0;padding:0;border:1.5px solid #72859c;background:#bac7d6;color:#293b53;border-radius:3px;touch-action:none;user-select:none;cursor:grab;overflow:hidden}.furniture:hover{background:#c9d4e0}.furniture:active{cursor:grabbing}.furniture.board{background:#465e80;color:white;border-color:#465e80}.furniture.desk{background:#899eb5}.furniture.obstacle{background:repeating-linear-gradient(45deg,#d0d5dc,#d0d5dc 5px,#b6bfca 5px,#b6bfca 8px)}.furniture.chosen{z-index:3;outline:2px solid #4086e2;outline-offset:1px}.furniture.collision{border:2px solid #bb4336}.furniture:disabled{opacity:1}.furniture-label{font-size:clamp(7px,1vw,12px);max-width:100%;overflow:hidden;text-overflow:clip}
  .seat{position:absolute;transform:translate(-50%,-50%);display:flex;align-items:center;justify-content:center;border-radius:3px;font-size:11px;font-weight:700;color:#293b53;border:1px solid #8494a8;pointer-events:none}.first{background:#c7e0f7;color:#263f60}.front{background:#e2ecf6;color:#293b53}.rest{background:#f1f3f6;color:#293b53}.blocked{background:#e7c7c3!important;color:#812d26!important}
  .seat.reference,.swatch.reference{background:#465e80!important;color:white!important}.seat.sameTable,.swatch.sameTable{background:#b4d6fa;color:#1c3e69}.seat.immediate,.swatch.immediate{background:#c9e6d6;color:#214a37}.seat.distant,.swatch.distant{background:#f9e3b9;color:#754d14}.seat.far,.swatch.far{background:#f1f3f6;color:#394b60}
  .legend{font-size:11px;margin:8px 0}.legend span{display:flex;align-items:center;gap:4px}.swatch{display:inline-flex;align-items:center;justify-content:center;width:17px;height:17px;border-radius:3px;border:1px solid #8494a8;font-style:normal;font-weight:700}
  .inspector{padding:12px}.inspector-tools{display:grid;gap:6px;margin:10px 0}.inspector-tools button,.move-tools button{font-size:12px;padding:5px}.move-tools{gap:4px;margin:6px 0}.move-tools span{width:100%}.move-tools button{width:33px}.seat-settings{display:grid;gap:6px;padding:10px 0;border-top:1px solid var(--line)}.seat-settings select{width:100%;font-size:12px}.warnings{border-top:1px solid var(--line);margin-top:12px;padding-top:10px}.warnings ul{font-size:12px;padding-left:17px;margin:7px 0;color:var(--fg)}.warnings li{margin-bottom:5px}.ok{margin-top:16px;color:var(--muted)}.feedback{background:var(--soft);padding:10px;border-left:3px solid #b75a48;margin:0 0 12px;overflow-wrap:anywhere}
  @media(max-width:1150px){.workspace{grid-template-columns:165px minmax(0,1fr)}.editor-body{grid-template-columns:minmax(0,1fr) 185px}}
  @media(max-width:900px){.workspace{grid-template-columns:minmax(0,1fr);gap:10px}.sidebar nav{display:flex;overflow-x:auto;padding-bottom:5px}.room-link{flex:0 0 110px;overflow:hidden}.room-link strong{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;line-clamp:2;overflow:hidden;text-overflow:ellipsis}.editor-body{grid-template-columns:minmax(0,1fr) 185px}}
  @media(max-width:680px){.editor-body{grid-template-columns:1fr}}
</style>
