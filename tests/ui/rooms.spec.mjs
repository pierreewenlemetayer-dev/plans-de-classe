import {test,expect} from '@playwright/test';

test.beforeEach(async({page})=>{
  await page.addInitScript(()=>{
    let rooms=[],nextId=1,dark=false;
    const timelines=new Map();
    const clone=value=>JSON.parse(JSON.stringify(value));
    const result=value=>({value:clone(value),warning:null});
    window.__pdcRooms=()=>clone(rooms);
    window.__TAURI_INTERNALS__={invoke:async(cmd,a={})=>{
      if(window.__pdcFailNext===cmd){window.__pdcFailNext=null;throw new Error('Échec simulé');}
      if(cmd==='read_theme')return dark;
      if(cmd==='write_theme'){dark=a.dark;return null;}
      if(cmd==='list_rooms')return clone(rooms);
      if(cmd==='create_room'){const r={id:nextId++,name:a.name,layout:clone(a.layout),canUndo:false,canRedo:false};rooms.push(r);timelines.set(r.id,{undo:[],redo:[]});return result(r);}
      if(cmd==='save_room'||cmd==='step_room_history'){
        const old=rooms.find(r=>r.id===a.id),t=timelines.get(a.id);
        let layout,name=old.name;
        if(cmd==='save_room'){
          layout=clone(a.layout);name=a.name;
          if(JSON.stringify(layout)!==JSON.stringify(old.layout)){t.undo.push(clone(old.layout));t.redo=[];}
        }else{
          const source=a.redo?t.redo:t.undo,other=a.redo?t.undo:t.redo;
          layout=source.pop();if(!layout)throw new Error('Historique vide');
          other.push(clone(old.layout));layout.nextItemId=Math.max(layout.nextItemId,old.layout.nextItemId);
        }
        const r={id:a.id,name,layout,canUndo:!!t.undo.length,canRedo:!!t.redo.length};rooms=rooms.map(r0=>r0.id===r.id?r:r0);return result(r);
      }
      if(cmd==='delete_room'){rooms=rooms.filter(r=>r.id!==a.id);return result(null);}
      throw new Error('Commande inattendue : '+cmd);
    }};
  });
});

test('salle : modèle, déplacement magnétique, rotation, places bloquées, zones, duplication et retour',async({page})=>{
  const errors=[];page.on('pageerror',err=>errors.push(err.message));page.on('dialog',d=>d.accept());
  await page.goto('/');
  await page.getByRole('button',{name:'Mes salles',exact:true}).click();
  await page.getByRole('button',{name:'Créer une salle',exact:true}).click();
  await page.getByLabel('Nom de la salle').fill('204');
  await page.getByLabel('Nombre de rangs').fill('3');
  await page.getByLabel('Tables par rang').fill('3');
  await page.getByRole('button',{name:'Créer',exact:true}).click();
  await expect(page.getByRole('heading',{name:'204',exact:true})).toBeVisible();
  await expect(page.getByText('18 places disponibles · 0 bloquées')).toBeVisible();
  const first=page.getByRole('button',{name:'Table double 3',exact:true});
  await first.click();
  const before=await page.evaluate(()=>window.__pdcRooms()[0].layout.items.find(i=>i.id===3));
  const box=await first.boundingBox();const canvas=await page.getByRole('group',{name:'Disposition de la salle'}).boundingBox();
  const scale=canvas.width/(await page.evaluate(()=>window.__pdcRooms()[0].layout.width));
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
  await page.mouse.down();await page.mouse.move(box.x+box.width/2+scale,box.y+box.height/2,{steps:5});await page.mouse.up();
  await expect.poll(()=>page.evaluate(()=>window.__pdcRooms()[0].layout.items.find(i=>i.id===3).x)).toBe(before.x+1);
  await page.getByRole('button',{name:'Tourner'}).click();
  await expect.poll(()=>page.evaluate(()=>window.__pdcRooms()[0].layout.items.find(i=>i.id===3).rotation)).toBe(1);
  await page.getByLabel('Bloquée',{exact:true}).first().check();
  await expect(page.getByText('17 places disponibles · 1 bloquée')).toBeVisible();
  await page.getByLabel('Zone de la place 2').selectOption('first');
  await expect.poll(()=>page.evaluate(()=>window.__pdcRooms()[0].layout.items.find(i=>i.id===3).seats[1].zone)).toBe('first');
  await page.getByRole('button',{name:'Table double 4',exact:true}).click({modifiers:['Shift']});
  await expect(page.getByRole('heading',{name:'2 éléments'})).toBeVisible();
  await page.getByRole('button',{name:'Dupliquer',exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>window.__pdcRooms()[0].layout.items.length)).toBe(13);
  await page.getByRole('button',{name:'Dupliquer la salle',exact:true}).click();
  await page.getByLabel('Nom de la salle').fill('306');
  await page.getByRole('button',{name:'Dupliquer',exact:true}).first().click();
  await expect(page.getByRole('heading',{name:'306',exact:true})).toBeVisible();
  const saved=await page.evaluate(()=>window.__pdcRooms());
  expect(saved[0].layout).toEqual(saved[1].layout);
  await page.getByRole('button',{name:'← Accueil'}).click();
  await page.getByRole('button',{name:'Mes salles',exact:true}).click();
  await expect(page.getByRole('heading',{name:'204',exact:true})).toBeVisible();
  await page.getByRole('button',{name:/306/}).click();
  await page.getByRole('button',{name:'Supprimer la salle',exact:true}).click();
  await expect(page.getByRole('heading',{name:'204',exact:true})).toBeVisible();
  expect(await page.evaluate(()=>window.__pdcRooms().length)).toBe(1);
  expect(errors).toEqual([]);
  if(process.env.PDC_ROOM_SCREENSHOT)await page.screenshot({path:process.env.PDC_ROOM_SCREENSHOT,fullPage:true});
});

test('salle vide, avertissements, erreur de sauvegarde et récupération',async({page})=>{
  await page.goto('/');
  await page.getByRole('button',{name:'Mes salles',exact:true}).click();
  await page.getByRole('button',{name:'Créer une salle',exact:true}).click();
  await page.getByLabel('Nom de la salle').fill('Salle libre');
  await page.getByLabel('Configuration de départ').selectOption('empty');
  await page.getByRole('button',{name:'Créer',exact:true}).click();
  await expect(page.getByText('Aucune place disponible.')).toBeVisible();
  await expect(page.getByText('Aucun tableau : les zones automatiques ne peuvent pas être déterminées.')).toBeVisible();
  await page.getByRole('button',{name:'+ Tableau',exact:true}).click();
  await expect(page.getByRole('button',{name:'Tableau 1',exact:true})).toBeVisible();
  await page.evaluate(()=>window.__pdcFailNext='save_room');
  await page.getByRole('button',{name:'+ Table simple',exact:true}).click();
  await expect(page.getByRole('alert')).toContainText('Échec simulé');
  await expect(page.getByRole('button',{name:'Table simple 2',exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'+ Table simple',exact:true}).click();
  await expect(page.getByRole('button',{name:'Table simple 2',exact:true})).toBeVisible();
  await expect(page.getByText('1 place disponible · 0 bloquées')).toBeVisible();
  await page.getByRole('button',{name:'Supprimer',exact:true}).click();
  await expect(page.getByText('Aucune place disponible.')).toBeVisible();
  await page.getByRole('button',{name:'+ Table simple',exact:true}).click();
  await expect(page.getByRole('button',{name:'Table simple 3',exact:true})).toBeVisible();
});

test('voisinage visible et annulation/rétablissement sans réutilisation des identifiants',async({page})=>{
  const errors=[];page.on('pageerror',err=>errors.push(err.message));
  await page.goto('/');await page.getByRole('button',{name:'Mes salles',exact:true}).click();
  await page.getByRole('button',{name:'Créer une salle',exact:true}).click();
  await page.getByLabel('Nom de la salle').fill('205');
  await page.getByLabel('Nombre de rangs').fill('3');
  await page.getByRole('button',{name:'Créer',exact:true}).click();
  const undo=page.getByRole('button',{name:'↶ Annuler',exact:true});
  const redo=page.getByRole('button',{name:'↷ Rétablir',exact:true});
  await expect(undo).toBeDisabled();await expect(redo).toBeDisabled();
  await page.getByRole('button',{name:'Table double 3',exact:true}).click();
  await page.getByRole('button',{name:'Voir le voisinage de la place 2'}).click();
  await expect(page.getByRole('group',{name:'Disposition de la salle'}).locator('.seat.sameTable')).toHaveCount(1);
  await expect(page.locator('.seat.immediate').first()).toBeVisible();
  await expect(page.locator('.seat.far').first()).toBeVisible();
  if(process.env.PDC_NEIGHBOR_SCREENSHOT)await page.screenshot({path:process.env.PDC_NEIGHBOR_SCREENSHOT,fullPage:true});
  await page.getByRole('button',{name:'Quitter le voisinage'}).click();
  await page.getByRole('button',{name:'Supprimer',exact:true}).click();
  await expect(page.getByRole('button',{name:'Table double 3',exact:true})).toHaveCount(0);
  await expect(undo).toBeEnabled();
  await page.evaluate(()=>window.__pdcFailNext='step_room_history');
  await undo.click();await expect(page.getByRole('alert')).toContainText('Échec simulé');
  await expect(undo).toBeEnabled();await undo.click();
  await expect(page.getByRole('button',{name:'Table double 3',exact:true})).toBeVisible();
  await expect(redo).toBeEnabled();await redo.click();
  await expect(page.getByRole('button',{name:'Table double 3',exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'+ Table simple',exact:true}).click();
  const added=await page.evaluate(()=>window.__pdcRooms()[0].layout.items.at(-1).id);
  await undo.click();await expect(redo).toBeEnabled();
  await page.getByRole('button',{name:'+ Table simple',exact:true}).click();
  expect(await page.evaluate(()=>window.__pdcRooms()[0].layout.items.at(-1).id)).toBeGreaterThan(added);
  await expect(redo).toBeDisabled();
  await page.getByRole('button',{name:'← Accueil'}).click();
  await page.getByRole('button',{name:'Mes salles',exact:true}).click();
  await expect(undo).toBeEnabled();
  await undo.click();await expect.poll(()=>page.evaluate(()=>window.__pdcRooms()[0].layout.items.some(i=>i.kind==='single'))).toBe(false);
  await page.getByRole('button',{name:'Table double 4',exact:true}).focus();
  await page.keyboard.press('Control+Shift+z');
  await expect.poll(()=>page.evaluate(()=>window.__pdcRooms()[0].layout.items.some(i=>i.kind==='single'))).toBe(true);
  expect(errors).toEqual([]);
});
