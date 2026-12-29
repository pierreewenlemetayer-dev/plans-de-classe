import {test,expect} from '@playwright/test';

test.beforeEach(async({page})=>{
  await page.addInitScript(()=>{
    let dark=false;
    const daily={id:'daily-2026-12-29.sqlite3',kind:'daily',modified:'2026-12-29T10:00:00+01:00',size:49152};
    const safety={id:'before-restore-20261229-100000-000000000.sqlite3',kind:'beforeRestore',modified:'2026-12-29T10:01:00+01:00',size:65536};
    const ticket={ticket:42,preview:{source:daily.id,schemaVersion:3,classes:[{name:'6e Fictive',active:2,retired:1}],groups:1,relations:1,rooms:2}};
    let copies=[daily],pending=false;
    window.__pdcRestoreCalls=0;
    window.__TAURI_INTERNALS__={invoke:async(cmd,a={})=>{
      if(cmd==='read_theme')return dark;
      if(cmd==='list_backups')return copies;
      if(cmd==='export_backup')return window.__pdcCancelExport?null:'Plans-de-classe-test.plcbackup';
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
        pending=false;dark=true;copies=[safety,daily];return {dark,safety,warning:null};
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
  await page.getByLabel('Je souhaite remplacer les données actuelles par cette sauvegarde.').check();
  await page.evaluate(()=>window.__pdcFailRestore=true);
  await page.getByRole('button',{name:'Restaurer cette sauvegarde'}).click();
  await expect(page.getByRole('alert')).toContainText('Copie de sécurité impossible');
  await expect(page.getByRole('heading',{name:'Aperçu de la sauvegarde'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Clair',exact:true})).toHaveAttribute('aria-pressed','true');
  await page.evaluate(()=>window.__pdcFailRestore=false);
  await page.getByRole('button',{name:'Restaurer cette sauvegarde'}).click();
  await expect(page.getByText('Restauration réussie.',{exact:false})).toBeVisible();
  await expect(page.getByRole('button',{name:'Sombre',exact:true})).toHaveAttribute('aria-pressed','true');
  await expect(page.getByRole('heading',{name:'Aperçu de la sauvegarde'})).toHaveCount(0);
  await page.getByText('Copies de sécurité (1)').click();
  await expect(page.getByText('Avant restauration',{exact:true})).toBeVisible();
  expect(await page.evaluate(()=>window.__pdcRestoreCalls)).toBe(2);
  expect(errors).toEqual([]);
  if(process.env.PDC_BACKUP_SCREENSHOT)await page.screenshot({path:process.env.PDC_BACKUP_SCREENSHOT,fullPage:true});
});
