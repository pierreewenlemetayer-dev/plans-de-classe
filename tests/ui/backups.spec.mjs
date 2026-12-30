import {test,expect} from '@playwright/test';

test.beforeEach(async({page})=>{
  await page.addInitScript(()=>{
    let dark=false;
    let year={year:null,classes:1,active:2,retired:1,groups:1,relations:1,plans:3,rooms:2};
    const daily={id:'daily-2026-12-29.sqlite3',kind:'daily',modified:'2026-12-29T10:00:00+01:00',size:49152};
    const safety={id:'before-restore-20261229-100000-000000000.sqlite3',kind:'beforeRestore',modified:'2026-12-29T10:01:00+01:00',size:65536};
    const ticket={ticket:42,preview:{source:daily.id,schemaVersion:8,schoolYear:2025,classes:[{name:'6e Fictive',active:2,retired:1}],groups:1,relations:1,rooms:2}};
    let copies=[daily],pending=false;
    window.__pdcRestoreCalls=0;window.__pdcResetCalls=0;window.__pdcExportCalls=0;
    window.__pdcYear=()=>({...year});
    window.__pdcDark=()=>dark;
    window.__pdcCopies=()=>copies.map(c=>c.id);
    window.__TAURI_INTERNALS__={invoke:async(cmd,a={})=>{
      if(cmd==='read_theme')return dark;
      if(cmd==='write_theme'){dark=a.dark;return null;}
      if(cmd==='school_year_overview')return {...year};
      if(cmd==='set_school_year'){
        if(a.expected!==year.year)throw new Error('Année modifiée');
        year={...year,year:a.year};return {value:{...year},warning:null};
      }
      if(cmd==='begin_school_year'||cmd==='reset_application_data'){
        window.__pdcResetCalls++;
        if(JSON.stringify(a.expected)!==JSON.stringify(year))throw new Error('Les données ont changé');
        if(window.__pdcFailReset)throw new Error('Suppression annulée : sauvegardes inaccessibles.');
        const factory=cmd==='reset_application_data';
        if(a.confirmation!==(factory?'EFFACER':'SUPPRIMER'))throw new Error('Confirmation incorrecte');
        year={year:factory?null:a.year,classes:0,active:0,retired:0,groups:0,relations:0,plans:0,rooms:factory?0:year.rooms};
        if(factory)dark=false;
        const removedBackups=copies.length;
        copies=[{...daily,id:'daily-2026-12-30.sqlite3'}];
        return {overview:{...year},dark,removedBackups,warning:null};
      }
      if(cmd==='list_classes')return year.classes?[{id:1,name:'6e Fictive',activeCount:year.active}]:[];
      if(cmd==='list_rooms')return year.rooms?[{id:1,name:'204',layout:{width:24,height:24,nextItemId:1,items:[]},canUndo:false,canRedo:false},{id:2,name:'306',layout:{width:24,height:24,nextItemId:1,items:[]},canUndo:false,canRedo:false}]:[];
      if(cmd==='list_plans')return [];

      if(cmd==='list_backups')return copies;
      if(cmd==='export_backup'){window.__pdcExportCalls++;return window.__pdcCancelExport?null:'Plans-de-classe-test.plcbackup';}
      if(cmd==='preview_external_backup'){
        if(window.__pdcInvalidExternal)throw new Error('Sauvegarde endommagée');
        if(window.__pdcCancelExternal)return null;
        pending=true;return {...ticket,preview:{...ticket.preview,source:'Externe.plcbackup'}};
      }
      if(cmd==='preview_local_backup'){pending=true;return ticket;}
      if(cmd==='cancel_restore'){pending=false;return null;}
      if(cmd==='restore_backup'){
        window.__pdcRestoreCalls++;
        if(!pending||a.ticket!==ticket.ticket)throw new Error('Aperçu expiré');
        if(window.__pdcFailRestore)throw new Error('Copie de sécurité impossible');
        pending=false;dark=true;year={...year,year:2025};copies=[safety,daily];return {dark,safety,warning:null};
      }
      throw new Error('Commande inattendue : '+cmd);
    }};
  });
});

test('sauvegarde, aperçu, annulation et restauration explicitement confirmée',async({page})=>{
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('/');
  await page.getByRole('button',{name:'Paramètres'}).click();
  await expect(page.getByText('Dernière sauvegarde quotidienne :')).toBeVisible();
  await page.getByRole('button',{name:'Créer une sauvegarde externe'}).click();
  await expect(page.getByText('Sauvegarde créée : Plans-de-classe-test.plcbackup')).toBeVisible();
  await page.evaluate(()=>window.__pdcCancelExport=true);
  await page.getByRole('button',{name:'Créer une sauvegarde externe'}).click();
  await expect(page.getByText('Sauvegarde créée : Plans-de-classe-test.plcbackup')).toHaveCount(0);
  await page.evaluate(()=>window.__pdcInvalidExternal=true);
  await page.getByRole('button',{name:'Ouvrir une sauvegarde externe'}).click();
  await expect(page.getByRole('alert')).toContainText('Sauvegarde endommagée');
  await expect(page.getByRole('button',{name:'Restaurer cette sauvegarde'})).toHaveCount(0);
  await page.getByRole('button',{name:'Examiner daily-2026-12-29.sqlite3'}).click();
  await expect(page.getByRole('heading',{name:'Aperçu de la sauvegarde'})).toBeVisible();
  await expect(page.getByText('6e Fictive',{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Restaurer cette sauvegarde'})).toBeDisabled();
  await page.getByRole('button',{name:'Annuler',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Aperçu de la sauvegarde'})).toHaveCount(0);
  expect(await page.evaluate(()=>window.__pdcRestoreCalls)).toBe(0);
  await page.evaluate(()=>window.__pdcInvalidExternal=false);
  await page.getByRole('button',{name:'Ouvrir une sauvegarde externe'}).click();
  await expect(page.getByText('Externe.plcbackup',{exact:true})).toBeVisible();
  await expect(page.getByText('Année scolaire : 2025–2026',{exact:true})).toBeVisible();
  await page.getByLabel('Je souhaite remplacer les données actuelles par cette sauvegarde.').check();
  await page.evaluate(()=>window.__pdcFailRestore=true);
  await page.getByRole('button',{name:'Restaurer cette sauvegarde'}).click();
  await expect(page.getByRole('alert')).toContainText('Copie de sécurité impossible');
  await expect(page.getByRole('heading',{name:'Aperçu de la sauvegarde'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Clair',exact:true})).toHaveAttribute('aria-pressed','true');
  await page.evaluate(()=>window.__pdcFailRestore=false);
  await page.getByRole('button',{name:'Restaurer cette sauvegarde'}).click();
  await expect(page.getByText('Restauration réussie.',{exact:false})).toBeVisible();
  await expect(page.getByText('Année actuelle : 2025–2026',{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Sombre',exact:true})).toHaveAttribute('aria-pressed','true');
  await expect(page.getByRole('heading',{name:'Aperçu de la sauvegarde'})).toHaveCount(0);
  await page.getByText('Copies de sécurité (1)').click();
  await expect(page.getByText('Avant restauration',{exact:true})).toBeVisible();
  expect(await page.evaluate(()=>window.__pdcRestoreCalls)).toBe(2);
  expect(errors).toEqual([]);
  if(process.env.PDC_BACKUP_SCREENSHOT)await page.screenshot({path:process.env.PDC_BACKUP_SCREENSHOT,fullPage:true});
});

test('année scolaire : intitulé non destructif, report, sauvegarde facultative, confirmation, échec et réussite',async({page})=>{
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('/');await page.getByRole('button',{name:'Paramètres'}).click();
  const year=page.getByRole('region',{name:'Année scolaire'});
  await expect(year.getByText('Année actuelle : Non renseignée')).toBeVisible();
  await year.getByRole('button',{name:'Renseigner l’année'}).click();
  await year.getByLabel('Année de début').fill('1899');
  await expect(year.getByRole('button',{name:'Enregistrer l’intitulé'})).toBeDisabled();
  await year.getByLabel('Année de début').fill('2026');
  await year.getByRole('button',{name:'Enregistrer l’intitulé'}).click();
  await expect(year.getByText('Année actuelle : 2026–2027')).toBeVisible();
  expect(await page.evaluate(()=>window.__pdcYear())).toEqual({year:2026,classes:1,active:2,retired:1,groups:1,relations:1,plans:3,rooms:2});
  await year.getByRole('button',{name:'Commencer une nouvelle année'}).click();
  await year.getByLabel('Année de début').fill('2026');
  await year.getByLabel('Confirmation de suppression').fill('SUPPRIMER');
  const confirm=year.getByRole('button',{name:'Effacer et commencer la nouvelle année'});
  await expect(confirm).toBeDisabled();
  await year.getByLabel('Année de début').fill('2027');
  await expect(confirm).toBeEnabled();
  await page.evaluate(()=>window.__pdcCancelExport=true);
  await year.getByRole('button',{name:'Sauvegarde externe facultative'}).click();
  await expect(year.getByText('Sauvegarde annulée. Aucune donnée supprimée.')).toBeVisible();
  await expect(confirm).toBeDisabled();
  await page.evaluate(()=>window.__pdcCancelExport=false);
  await year.getByRole('button',{name:'Sauvegarde externe facultative'}).click();
  await expect(year.getByText('Copie créée : Plans-de-classe-test.plcbackup.',{exact:false})).toBeVisible();
  await year.getByLabel('Confirmation de suppression').fill('SUPPRIMER');
  await year.getByRole('button',{name:'Reporter'}).click();
  expect(await page.evaluate(()=>window.__pdcResetCalls)).toBe(0);
  expect(await page.evaluate(()=>window.__pdcYear().classes)).toBe(1);
  // Preserve the theme and non-sensitive print preferences during rollover.
  await page.getByRole('button',{name:'Sombre',exact:true}).click();
  await expect(page.getByRole('button',{name:'Sombre',exact:true})).toHaveAttribute('aria-pressed','true');
  await page.evaluate(()=>localStorage.setItem('pdc-documents','{"color":true}'));
  await year.getByRole('button',{name:'Commencer une nouvelle année'}).click();
  await year.getByLabel('Année de début').fill('2027');
  await year.getByLabel('Confirmation de suppression').fill('supprimer');
  await expect(confirm).toBeDisabled();
  await year.getByLabel('Confirmation de suppression').fill('SUPPRIMER');
  await page.evaluate(()=>window.__pdcFailReset=true);
  await confirm.click();
  await expect(year.getByRole('alert')).toContainText('Suppression annulée');
  await expect(confirm).toBeDisabled();
  expect(await page.evaluate(()=>window.__pdcYear().plans)).toBe(3);
  await page.evaluate(()=>window.__pdcFailReset=false);
  await year.getByLabel('Confirmation de suppression').fill('SUPPRIMER');
  await confirm.click();
  await expect(year.getByText('Nouvelle année 2027–2028 prête.',{exact:false})).toBeVisible();
  expect(await page.evaluate(()=>window.__pdcYear())).toEqual({year:2027,classes:0,active:0,retired:0,groups:0,relations:0,plans:0,rooms:2});
  expect(await page.evaluate(()=>localStorage.getItem('pdc-documents'))).toBe('{"color":true}');
  expect(await page.evaluate(()=>window.__pdcDark())).toBe(true);
  expect(await page.evaluate(()=>window.__pdcCopies())).toEqual(['daily-2026-12-30.sqlite3']);
  await page.getByRole('button',{name:'← Accueil'}).click();
  await page.getByRole('button',{name:'Mes classes',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Mes classes'})).toBeVisible();
  await expect(page.getByText('6e Fictive',{exact:true})).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('réinitialisation complète : confirmation distincte, annulation et retour aux réglages par défaut',async({page})=>{
  await page.goto('/');await page.getByRole('button',{name:'Paramètres'}).click();
  const year=page.getByRole('region',{name:'Année scolaire'});
  await expect(year.getByText('Année actuelle : Non renseignée')).toBeVisible();
  await page.getByRole('button',{name:'Sombre',exact:true}).click();
  await expect(page.getByRole('button',{name:'Sombre',exact:true})).toHaveAttribute('aria-pressed','true');
  await page.evaluate(()=>localStorage.setItem('pdc-documents','{"color":true}'));
  await year.getByText('Réinitialisation complète',{exact:true}).click();
  await year.getByRole('button',{name:'Réinitialiser toutes les données'}).click();
  await expect(year.getByText('Également supprimés :',{exact:false})).toBeVisible();
  const confirm=year.getByRole('button',{name:'Effacer toutes les données'});
  await year.getByLabel('Confirmation de suppression').fill('SUPPRIMER');
  await expect(confirm).toBeDisabled();
  await year.getByRole('button',{name:'Annuler',exact:true}).click();
  expect(await page.evaluate(()=>window.__pdcResetCalls)).toBe(0);
  await year.getByText('Réinitialisation complète',{exact:true}).click();
  await year.getByRole('button',{name:'Réinitialiser toutes les données'}).click();
  await year.getByLabel('Confirmation de suppression').fill('EFFACER');
  await confirm.click();
  await expect(year.getByText('Réinitialisation terminée.',{exact:false})).toBeVisible();
  expect(await page.evaluate(()=>window.__pdcYear())).toEqual({year:null,classes:0,active:0,retired:0,groups:0,relations:0,plans:0,rooms:0});
  expect(await page.evaluate(()=>localStorage.getItem('pdc-documents'))).toBeNull();
  await expect(page.getByRole('button',{name:'Clair',exact:true})).toHaveAttribute('aria-pressed','true');
});
