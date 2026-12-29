import {test,expect} from '@playwright/test';

test.beforeEach(async({page})=>{
  // Local UI test double only. The desktop uses Rust/SQLite instead.
  await page.addInitScript(()=>{
    let classes=[],roster=[],groups=[],relations=[],nextId=1,dark=false;
    const clone=value=>JSON.parse(JSON.stringify(value));
    const result=value=>({value,warning:null});
    window.__TAURI_INTERNALS__={invoke:async(cmd,a={})=>{
      if(window.__pdcFailNext===cmd){window.__pdcFailNext=null;throw new Error('Échec simulé');}
      if(cmd==='read_theme')return dark;
      if(cmd==='write_theme'){dark=a.dark;return null;}
      if(cmd==='list_classes')return classes.map(c=>({...c,activeCount:roster.filter(s=>s.classId===c.id&&s.active).length}));
      if(cmd==='list_students')return clone(roster.filter(s=>s.classId===a.classId));
      if(cmd==='list_groups')return clone(groups.filter(g=>g.classId===a.classId));
      if(cmd==='list_relations')return clone(relations.filter(r=>r.classId===a.classId));
      if(cmd==='create_class'){const id=nextId++;classes.push({id,name:a.name});return result(id);}
      if(cmd==='rename_class'){classes.find(c=>c.id===a.id).name=a.name;return result(null);}
      if(cmd==='add_students'){a.names.forEach(n=>roster.push({...n,id:nextId++,classId:a.classId,sex:'unknown',placement:'free',talk:'ordinary',solo:'free',active:true}));return result(null);}
      if(cmd==='update_student'){const s=roster.find(x=>x.id===a.id);s[a.field]=a.field==='active'?a.value==='1':a.value;return result(clone(s));}
      if(cmd==='transfer_student'){
        const s=roster.find(x=>x.id===a.id);s.classId=a.target;
        groups.forEach(g=>g.memberIds=g.memberIds.filter(id=>id!==a.id));
        relations=relations.filter(r=>r.studentA!==a.id&&r.studentB!==a.id);return result(null);
      }
      if(cmd==='permanently_delete_student'||cmd==='permanently_delete_class'){
        const isClass=cmd==='permanently_delete_class';
        const ids=roster.filter(s=>isClass?s.classId===a.id:s.id===a.id).map(s=>s.id);
        roster=roster.filter(s=>!ids.includes(s.id));
        groups=groups.filter(g=>!isClass||g.classId!==a.id);
        groups.forEach(g=>g.memberIds=g.memberIds.filter(id=>!ids.includes(id)));
        relations=relations.filter(r=>!ids.includes(r.studentA)&&!ids.includes(r.studentB));
        if(isClass)classes=classes.filter(c=>c.id!==a.id);
        return result(3);
      }
      if(cmd==='save_group'){
        const id=a.groupId??nextId++;
        const row={id,classId:a.classId,name:a.name,memberIds:[...a.memberIds]};
        groups=groups.filter(g=>g.id!==id).concat(row);
        return result(id);
      }
      if(cmd==='delete_group'){groups=groups.filter(g=>g.id!==a.id);return result(null);}
      if(cmd==='set_relation'){
        const studentA=Math.min(a.first,a.second),studentB=Math.max(a.first,a.second);
        relations=relations.filter(r=>!(r.studentA===studentA&&r.studentB===studentB&&r.kind===a.kind));
        relations.push({classId:a.classId,studentA,studentB,kind:a.kind,strength:a.strength});return result(null);
      }
      if(cmd==='delete_relation'){
        const studentA=Math.min(a.first,a.second),studentB=Math.max(a.first,a.second);
        relations=relations.filter(r=>!(r.studentA===studentA&&r.studentB===studentB&&r.kind===a.kind));return result(null);
      }
      throw new Error('Commande inattendue : '+cmd);
    }};
  });
});

test('parcours complet : élèves, groupe, relations réciproques et erreur de sauvegarde',async({page})=>{
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  page.on('dialog',dialog=>dialog.accept());
  await page.goto('/');
  await page.getByRole('button',{name:'Mes classes',exact:true}).click();
  await page.getByRole('button',{name:'Créer une classe',exact:true}).click();
  await page.getByLabel('Nom de la classe').fill('6e Fictive');
  await page.getByRole('button',{name:'Créer',exact:true}).click();
  await page.getByRole('button',{name:'+ Ajouter un élève',exact:true}).click();
  await page.locator('#last').fill('FICTIF');
  await page.locator('#first').fill('Camille');
  await page.getByRole('button',{name:'Ajouter',exact:true}).click();
  await expect(page.getByRole('button',{name:'Ouvrir la fiche de Camille FICTIF'})).toBeVisible();
  await page.getByLabel('Placement de Camille FICTIF',{exact:true}).selectOption('first_required');
  await expect(page.getByLabel('Placement de Camille FICTIF',{exact:true})).toHaveValue('first_required');
  await page.getByRole('button',{name:'Importer une liste'}).click();
  await page.getByLabel('Liste à importer').fill('DE LA TESTE;Jean-Paul\nEXEMPLE;Alex');
  await page.getByRole('button',{name:'Prévisualiser'}).click();
  await page.getByRole('button',{name:'Ajouter les 2 élèves'}).click();
  await expect(page.locator('.roster tbody tr')).toHaveCount(3);
  await page.getByRole('button',{name:/^Groupes \(/}).click();
  await page.getByRole('button',{name:'+ Nouveau groupe'}).click();
  await page.getByLabel('Nom du groupe').fill('Groupe 1');
  await page.getByLabel('Camille FICTIF',{exact:true}).check();
  await page.getByLabel('Alex EXEMPLE',{exact:true}).check();
  await page.getByRole('button',{name:'Enregistrer le groupe'}).click();
  await expect(page.getByText('2 élèves actifs')).toBeVisible();
  await page.getByRole('button',{name:'Voir les élèves'}).click();
  await expect(page.locator('.roster tbody tr')).toHaveCount(2);
  await expect(page.getByRole('button',{name:'Ouvrir la fiche de Jean-Paul DE LA TESTE'})).toHaveCount(0);
  await page.getByRole('button',{name:'Ouvrir la fiche de Camille FICTIF'}).click();
  await expect(page.getByRole('heading',{name:'Fiche de Camille FICTIF'})).toBeVisible();
  await page.getByLabel('Autre élève',{exact:true}).selectOption({label:'Alex EXEMPLE'});
  await page.getByLabel('Relation',{exact:true}).selectOption('avoid_near');
  await page.getByLabel('Priorité',{exact:true}).selectOption('required');
  await page.getByRole('button',{name:'Ajouter la relation'}).click();
  await expect(page.getByLabel('Relations de Camille FICTIF')).toHaveText('1');
  await page.getByRole('button',{name:'Ouvrir la fiche de Alex EXEMPLE'}).click();
  await expect(page.getByText('Éloigner suffisamment',{exact:true}).first()).toBeVisible();
  await page.getByLabel('Autre élève',{exact:true}).selectOption({label:'Camille FICTIF'});
  await page.getByLabel('Relation',{exact:true}).selectOption('pair');
  await page.getByRole('button',{name:'Ajouter la relation'}).click();
  await expect(page.getByText('Consignes contradictoires pour ce binôme.')).toHaveCount(2);
  await page.getByLabel('Supprimer la relation Former un binôme Camille FICTIF').click();
  await expect(page.getByText('Consignes contradictoires pour ce binôme.')).toHaveCount(0);
  await page.getByRole('button',{name:'Fermer la fiche'}).click();
  await page.evaluate(()=>window.__pdcFailNext='update_student');
  await page.getByLabel('Bavardage de Camille FICTIF',{exact:true}).selectOption('very_high');
  await expect(page.getByRole('alert')).toContainText('Échec simulé');
  await expect(page.getByLabel('Bavardage de Camille FICTIF',{exact:true})).toHaveValue('ordinary');
  await page.getByLabel('Bavardage de Camille FICTIF',{exact:true}).selectOption('high');
  await expect(page.getByRole('status')).toContainText('Données enregistrées localement');
  await page.getByRole('button',{name:/^Groupes \(/}).click();
  await page.getByRole('button',{name:'Supprimer',exact:true}).click();
  await expect(page.getByText('Aucun groupe enregistré')).toBeVisible();
  await page.getByRole('button',{name:'Élèves',exact:true}).click();
  await expect(page.locator('.roster tbody tr')).toHaveCount(3);
  await page.getByRole('button',{name:'Ouvrir la fiche de Alex EXEMPLE'}).click();
  await expect(page.getByText('Éloigner suffisamment',{exact:true}).first()).toBeVisible();
  await page.getByRole('button',{name:'Fermer la fiche'}).click();
  // Table scrolling must be contained in the roster, not the whole window.
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)).toBeTruthy();
  expect(errors).toEqual([]);
  if(process.env.PDC_SCREENSHOT)await page.screenshot({path:process.env.PDC_SCREENSHOT,fullPage:true});
});

test('retirer puis réintégrer un membre et quitter sans perdre les fiches',async({page})=>{
  page.on('dialog',dialog=>dialog.accept());
  await page.goto('/');
  await page.getByRole('button',{name:'Mes classes',exact:true}).click();
  await page.getByRole('button',{name:'Créer une classe',exact:true}).click();
  await page.getByLabel('Nom de la classe').fill('Classe fictive');
  await page.getByRole('button',{name:'Créer',exact:true}).click();
  await page.getByRole('button',{name:'Importer une liste'}).click();
  await page.getByLabel('Liste à importer').fill('FICTIF;Alex\nFICTIF;Camille');
  await page.getByRole('button',{name:'Prévisualiser'}).click();
  await page.getByRole('button',{name:'Ajouter les 2 élèves'}).click();
  await expect(page.locator('.roster tbody tr')).toHaveCount(2);
  await page.getByRole('button',{name:/^Groupes \(/}).click();
  await page.getByRole('button',{name:'+ Nouveau groupe'}).click();
  await page.getByLabel('Nom du groupe').fill('Groupe A');
  await page.getByRole('button',{name:'Tous les actifs'}).click();
  await page.getByRole('button',{name:'Enregistrer le groupe'}).click();
  await page.getByRole('button',{name:'Modifier',exact:true}).click();
  await page.getByLabel('Nom du groupe').fill('Groupe renommé');
  await page.getByLabel('Alex FICTIF',{exact:true}).uncheck();
  await page.getByRole('button',{name:'Enregistrer le groupe'}).click();
  await expect(page.getByText('Groupe renommé',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Voir les élèves'}).click();
  await expect(page.locator('.roster tbody tr')).toHaveCount(1);
  await expect(page.getByRole('button',{name:'Ouvrir la fiche de Camille FICTIF'})).toBeVisible();
  await page.getByRole('button',{name:'Retirer',exact:true}).click();
  await page.getByLabel('Afficher les élèves retirés (1)').check();
  await page.getByRole('button',{name:'Réintégrer',exact:true}).click();
  await expect(page.getByRole('button',{name:'Retirer',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'← Accueil',exact:true}).click();
  await page.getByRole('button',{name:'Mes classes',exact:true}).click();
  await expect(page.locator('.roster tbody tr')).toHaveCount(2);
  await page.getByRole('button',{name:/^Groupes \(/}).click();
  await expect(page.getByText('Groupe renommé',{exact:true})).toBeVisible();
  await expect(page.getByText('1 élève actif')).toBeVisible();
});

test('transfert et suppression définitive : confirmation, erreur et conservation des autres fiches',async({page})=>{
  const errors=[];page.on('pageerror',err=>errors.push(err.message));
  page.on('dialog',dialog=>dialog.accept());
  await page.goto('/');
  await page.getByRole('button',{name:'Mes classes',exact:true}).click();
  await page.getByRole('button',{name:'Créer une classe',exact:true}).click();
  await page.getByLabel('Nom de la classe').fill('Classe A');
  await page.getByRole('button',{name:'Créer',exact:true}).click();
  await page.getByRole('button',{name:'Importer une liste'}).click();
  await page.getByLabel('Liste à importer').fill('FICTIF;Alex\nEXEMPLE;Camille');
  await page.getByRole('button',{name:'Prévisualiser'}).click();
  await page.getByRole('button',{name:'Ajouter les 2 élèves'}).click();
  await expect(page.locator('.roster tbody tr')).toHaveCount(2);
  await page.getByLabel('Placement de Alex FICTIF',{exact:true}).selectOption('first_required');
  await page.getByRole('button',{name:/^Groupes \(/}).click();
  await page.getByRole('button',{name:'+ Nouveau groupe'}).click();
  await page.getByLabel('Nom du groupe').fill('Groupe A');
  await page.getByRole('button',{name:'Tous les actifs'}).click();
  await page.getByRole('button',{name:'Enregistrer le groupe'}).click();
  await expect(page.getByText('2 élèves actifs')).toBeVisible();
  await page.getByRole('button',{name:'Élèves',exact:true}).click();
  await page.getByRole('button',{name:'Ouvrir la fiche de Alex FICTIF'}).click();
  await page.getByLabel('Autre élève',{exact:true}).selectOption({label:'Camille EXEMPLE'});
  await page.getByRole('button',{name:'Ajouter la relation'}).click();
  await expect(page.getByLabel('Relations de Alex FICTIF')).toHaveText('1');
  await page.getByRole('button',{name:'+ Nouvelle'}).click();
  await page.getByLabel('Nom de la classe').fill('Classe B');
  await page.getByRole('button',{name:'Créer',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Classe B'})).toBeVisible();
  await page.getByRole('button',{name:/Classe A/}).click();
  await page.getByRole('button',{name:'Ouvrir la fiche de Alex FICTIF'}).click();
  await page.getByRole('button',{name:'Transférer vers une autre classe'}).click();
  await expect(page.getByRole('button',{name:'Confirmer le transfert'})).toBeDisabled();
  await page.getByLabel('Classe de destination').selectOption({label:'Classe B'});
  await page.getByRole('button',{name:'Confirmer le transfert'}).click();
  await expect(page.getByText('Élève transféré vers « Classe B ».')).toBeVisible();
  await expect(page.getByLabel('Relations de Camille EXEMPLE')).toHaveText('0');
  await page.getByRole('button',{name:/^Groupes \(/}).click();
  await expect(page.getByText('1 élève actif')).toBeVisible();
  await page.getByRole('button',{name:/Classe B/}).click();
  await expect(page.getByLabel('Placement de Alex FICTIF',{exact:true})).toHaveValue('first_required');
  await page.getByRole('button',{name:'Ouvrir la fiche de Alex FICTIF'}).click();
  await page.getByRole('button',{name:'Supprimer l’élève',exact:true}).click();
  const confirm=page.getByRole('button',{name:'Supprimer définitivement l’élève',exact:true});
  await expect(confirm).toBeDisabled();
  await page.getByLabel('Je comprends que cette suppression est irréversible.').check();
  await page.evaluate(()=>window.__pdcFailNext='permanently_delete_student');
  await confirm.click();
  await expect(page.getByRole('alert')).toContainText('Échec simulé');
  await expect(confirm).toBeDisabled();
  await page.getByLabel('Je comprends que cette suppression est irréversible.').check();
  await confirm.click();
  await expect(page.getByText('Élève supprimé définitivement.')).toBeVisible();
  await expect(page.getByRole('button',{name:'Ouvrir la fiche de Alex FICTIF'})).toHaveCount(0);
  await page.getByRole('button',{name:'Supprimer la classe',exact:true}).click();
  const deleteClass=page.getByRole('button',{name:'Supprimer définitivement la classe'});
  await expect(deleteClass).toBeDisabled();
  await page.getByLabel('Je comprends que cette suppression est irréversible.').check();
  await deleteClass.click();
  await expect(page.getByText('Classe supprimée définitivement.')).toBeVisible();
  await expect(page.getByRole('heading',{name:'Classe A'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Ouvrir la fiche de Camille EXEMPLE'})).toBeVisible();
  expect(errors).toEqual([]);
});
