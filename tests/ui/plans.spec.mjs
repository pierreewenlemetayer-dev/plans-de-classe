import {test,expect} from '@playwright/test';

test.beforeEach(async({page})=>{
  await page.addInitScript(()=>{
    const clone=v=>JSON.parse(JSON.stringify(v));
    const students=Array.from({length:4},(_,i)=>({id:i+1,classId:1,firstName:['Alice','Basile','Camille','Dorian'][i],lastName:'Fictif',active:true,sex:'unknown',placement:i===0?'first_required':'free',talk:'ordinary',solo:'free'}));
    const make=(id,x,y,kind)=>({id,x,y,kind,rotation:0,seats:Array.from({length:kind==='double'?2:0},()=>({blocked:false,zone:'auto'}))});
    const layout={width:24,height:24,nextItemId:6,items:[make(1,8,1,'board'),make(2,17,3,'desk'),make(3,3,7,'double'),make(4,15,7,'double'),make(5,3,15,'double')]};
    const otherLayout={...layout,nextItemId:16,items:layout.items.map(i=>({...i,id:i.id+10}))};
    const plans=[];let next=1;
    const summarize=({layout,settings,entries,students,stale,...s})=>s;
    const result=value=>({value:clone(value),warning:null});
    window.__pdcPlans=()=>clone(plans);
    window.__TAURI_INTERNALS__={invoke:async(cmd,a={})=>{
      if(cmd==='read_theme')return false;
      if(cmd==='list_classes')return [{id:1,name:'6e Fictive',activeCount:4}];
      if(cmd==='list_rooms')return [{id:1,name:'204',layout:clone(layout),canUndo:false,canRedo:false},{id:2,name:'306',layout:clone(otherLayout),canUndo:false,canRedo:false}];
      if(cmd==='list_groups')return [{id:2,classId:1,name:'Groupe 1',memberIds:[1,2]}];
      if(cmd==='list_relations')return [{studentA:1,studentB:2,kind:'pair',strength:'required'}];
      if(cmd==='list_plans')return plans.map(summarize);
      if(cmd==='list_students')return clone(students);
      if(cmd==='list_plan_history')return clone(plans.filter(p=>p.validatedAt&&p.classId===a.classId).map(({id,classId,groupId,roomId,name,validatedAt,layout,entries})=>({id,classId,groupId,roomId,name,validatedAt,layout,entries})));
      if(cmd==='get_plan')return clone(plans.find(p=>p.id===a.id));
      if(cmd==='create_plan'){
        const source=plans.find(p=>p.id===a.source),pupils=a.groupId?students.slice(0,2):students;
        const number=plans.filter(p=>p.classId===a.classId&&p.groupId===a.groupId&&p.roomId===a.roomId).length+1;
        const p={id:next++,classId:a.classId,groupId:a.groupId,roomId:a.roomId,number,name:'P'+number,layout:clone(a.roomId===2?otherLayout:layout),settings:{occupation:'spread',talkative:true,mixedPairs:false,generalMix:false,renewal:true},createdAt:'2026-12-30T12:00:00Z',validatedAt:null,students:pupils,entries:pupils.map(s=>({studentId:s.id,seatKey:source?.entries.find(e=>e.studentId===s.id)?.seatKey??null,locked:false})),stale:false};
        plans.push(clone(p));return result(p);
      }
      if(cmd==='save_plan'){
        if(window.__pdcFailSave){window.__pdcFailSave=false;throw new Error('Disque indisponible');}
        const p=plans.find(p=>p.id===a.id);if(p.validatedAt)throw new Error('Plan validé');
        p.name=a.name;p.settings=clone(a.settings);p.entries=clone(a.entries);if(a.validate){p.validatedAt='2026-12-30T12:00:00Z';p.entries.forEach(e=>e.locked=false);}
        return result(p);
      }
      if(cmd==='delete_plan'){plans.splice(plans.findIndex(p=>p.id===a.id),1);return result(null);}
      throw new Error('Commande inattendue : '+cmd);
    }};
  });
});

test('plan : véritable génération, banc, échange, verrou, nouvelle proposition, annulation et validation',async({page})=>{
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('/');await page.getByRole('button',{name:'Mes plans de classe',exact:true}).click();
 await page.getByRole('button',{name:'Nouveau plan',exact:true}).click();
 await expect(page.getByText('0 / 4 élèves placés')).toBeVisible();
 await page.getByRole('button',{name:'Générer le plan',exact:true}).click();
 await expect(page.getByText('4 / 4 élèves placés')).toBeVisible();
 await expect(page.getByText('✓ Tous les impératifs respectés')).toBeVisible();
 const original=await page.evaluate(()=>window.__pdcPlans()[0].entries);
 const alice=page.getByRole('button',{name:'Alice Fictif',exact:true});
 await alice.click();await page.getByRole('button',{name:'Verrouiller',exact:true}).click();
 await expect(page.getByRole('button',{name:'Alice Fictif (verrouillé)',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Basile Fictif',exact:true}).click();
 await expect(page.getByRole('alert')).toContainText('Déverrouille');
 await page.keyboard.press('Escape');
 await page.getByRole('button',{name:'Basile Fictif',exact:true}).click();
 await page.getByRole('button',{name:'Alice Fictif (verrouillé)',exact:true}).click();
 await expect(page.getByRole('alert')).toContainText('verrouillée');
 await page.getByRole('button',{name:'Nouvelle proposition',exact:true}).click();
 await expect(page.getByText('Proposition enregistrée.')).toBeVisible();
 await expect.poll(()=>page.evaluate(()=>window.__pdcPlans()[0].entries.find(e=>e.studentId===1).seatKey)).toBe(original.find(e=>e.studentId===1).seatKey);
 await page.getByRole('button',{name:'Camille Fictif',exact:true}).click();
 await page.getByRole('button',{name:'Déposer sur le banc'}).click();
 await expect(page.getByText('3 / 4 élèves placés')).toBeVisible();
 await page.getByRole('button',{name:'↶ Annuler'}).click();
 await expect(page.getByText('4 / 4 élèves placés')).toBeVisible();
 await page.getByRole('button',{name:'↷ Rétablir'}).click();
 await expect(page.getByText('3 / 4 élèves placés')).toBeVisible();
 // Drag bench card onto an empty seat.
 const free=page.getByRole('button',{name:/^Place libre /}).first();
 await page.getByRole('button',{name:'Camille',exact:true}).dragTo(free);
 await expect(page.getByText('4 / 4 élèves placés')).toBeVisible();
 page.on('dialog',d=>d.accept());
 await page.getByRole('button',{name:'Valider le plan',exact:true}).click();
 await expect(page.getByRole('heading',{name:'P1 · Validé'})).toBeVisible();
 expect((await page.evaluate(()=>window.__pdcPlans()[0].entries)).every(e=>!e.locked)).toBe(true);
 await page.getByRole('button',{name:'Dupliquer',exact:true}).click();
 await expect(page.getByLabel('Nom du plan')).toHaveValue('P2');
 await expect(page.getByText('4 / 4 élèves placés')).toBeVisible();
 await expect(page.getByRole('button',{name:'Alice Fictif',exact:true})).toBeEnabled();
 expect(errors).toEqual([]);
});

test('brouillon : échec d’enregistrement, reprise, choix du groupe et persistance après navigation',async({page})=>{
 await page.goto('/');await page.getByRole('button',{name:'Mes plans de classe',exact:true}).click();
 await page.getByLabel('Groupe',{exact:true}).selectOption('2');
 await page.getByRole('button',{name:'Nouveau plan',exact:true}).click();
 await expect(page.getByText('0 / 2 élèves placés')).toBeVisible();
 await page.evaluate(()=>window.__pdcFailSave=true);
 await page.getByRole('button',{name:'Alice',exact:true}).click();await page.getByRole('button',{name:'Place libre 3:0',exact:true}).click();
 await expect(page.getByRole('alert')).toContainText('Disque indisponible');
 await expect(page.getByText('0 / 2 élèves placés')).toBeVisible();
 await page.getByRole('button',{name:'Alice',exact:true}).click();await page.getByRole('button',{name:'Place libre 3:0',exact:true}).click();
 await expect(page.getByText('1 / 2 élèves placés')).toBeVisible();
 await page.getByRole('button',{name:'← Accueil'}).click();
 await page.getByRole('button',{name:'Mes plans de classe',exact:true}).click();
 await page.getByLabel('Groupe',{exact:true}).selectOption('2');
 await page.getByRole('button',{name:'P1 Brouillon'}).click();
 await expect(page.getByText('1 / 2 élèves placés')).toBeVisible();
 await expect(page.getByRole('button',{name:'Alice Fictif',exact:true})).toBeVisible();
 page.once('dialog',d=>d.dismiss());
 await page.getByRole('button',{name:'Valider le plan',exact:true}).click();
 await expect(page.getByLabel('Nom du plan')).toBeVisible();
 expect(await page.evaluate(()=>window.__pdcPlans()[0].validatedAt)).toBeNull();
});

test('historique validé, renouvellement et référence dans une deuxième salle',async({page})=>{
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('/');await page.getByRole('button',{name:'Mes plans de classe',exact:true}).click();
 await page.getByRole('button',{name:'Nouveau plan',exact:true}).click();
 await expect(page.getByLabel('Mode de génération')).toHaveCount(0);
 await page.getByRole('button',{name:'Générer le plan',exact:true}).click();
 await expect(page.getByText('4 / 4 élèves placés')).toBeVisible();
 await page.getByRole('button',{name:'Valider le plan',exact:true}).click();
 await expect(page.getByRole('heading',{name:'P1 · Validé'})).toBeVisible();
 await page.getByLabel('Salle',{exact:true}).selectOption('2');
 await page.getByRole('button',{name:'Nouveau plan',exact:true}).click();
 await expect(page.getByLabel('Mode de génération')).toHaveValue('0');
 await page.getByText('Paramètres de génération',{exact:true}).click();
 const renewal=page.getByLabel('Renouveler les placements et favoriser l’équité');
 await expect(renewal).toBeChecked();
 await page.getByLabel('Mode de génération').selectOption('1');
 await expect(renewal).toBeDisabled();await expect(renewal).toBeChecked();
 await page.getByRole('button',{name:'Générer le plan',exact:true}).click();
 await expect(page.getByText('4 / 4 élèves placés')).toBeVisible();
 await expect(page.getByText(/Ressemblance · P1 · 204/)).toBeVisible();
 const originalPairs=await page.evaluate(()=>{
   const es=window.__pdcPlans()[0].entries.filter(e=>e.seatKey!==null);
   return es.flatMap((e,i)=>es.slice(i+1).filter(k=>k.seatKey.split(':')[0]===e.seatKey.split(':')[0]).map(k=>[e.studentId,k.studentId]));
 });
 expect(originalPairs.length).toBeGreaterThan(0);
 await expect(page.getByText(originalPairs.length+'/'+originalPairs.length+' binômes conservés',{exact:true})).toBeVisible();
 const copied=await page.evaluate(()=>window.__pdcPlans()[1].entries);
 for(const [a,b] of originalPairs)expect(copied.find(e=>e.studentId===a).seatKey.split(':')[0]).toBe(copied.find(e=>e.studentId===b).seatKey.split(':')[0]);
 await expect(page.getByText(/places conservées/)).toHaveCount(0);
 await page.getByLabel('Mode de génération').selectOption('0');
 await expect(renewal).toBeEnabled();await expect(renewal).toBeChecked();
 await page.getByRole('button',{name:'Historique',exact:true}).click();
 await expect(page.getByRole('region',{name:'Historique de la classe'}).getByRole('row')).toHaveCount(2); // header + first validated plan only
 await page.getByLabel('Élève de l’historique').selectOption('1');
 await expect(page.getByText('1 plan(s) · 1 placement(s) · 1 place(s) distincte(s) · 1 binôme(s) distinct(s)')).toBeVisible();
 await page.getByRole('region',{name:'Historique de la classe'}).getByRole('button',{name:/P1 · 204/}).click();
 await expect(page.getByRole('heading',{name:'P1 · Validé'})).toBeVisible();
 await expect(page.getByLabel('Salle',{exact:true})).toHaveValue('1');
 expect(errors).toEqual([]);
});
