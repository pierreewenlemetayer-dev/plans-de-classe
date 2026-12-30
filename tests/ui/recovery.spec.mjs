import {test,expect} from '@playwright/test';

test.beforeEach(async({page})=>{
  await page.addInitScript(()=>{
    const initial={ready:false,dark:false,canRecover:true,message:'La base principale est endommagée.'};
    const copy={id:'daily-2026-12-29.sqlite3',kind:'daily',modified:'2026-12-29T10:00:00+01:00',size:49152};
    const raw={id:'recovery-original-20261229-100000-000000000',kind:'recoveryOriginal',modified:'2026-12-29T10:00:00+01:00',size:500};
    const preview={ticket:42,preview:{source:copy.id,schemaVersion:8,schoolYear:2026,classes:[{name:'6e Fictive',active:2,retired:1}],groups:1,relations:1,rooms:2,plans:3}};
    let active=false,staged=false;
    const mode=new URLSearchParams(location.search).get('mode');
    window.__pdcRecoveryInitial=mode==='blocked'?{...initial,canRecover:false,message:'Plans de classe est déjà ouvert.'}:{...initial};
    window.__pdcFailList=mode==='missing';window.__pdcCalls=[];window.__pdcRecoveryCount=0;window.__pdcEmptyCount=0;
    window.__TAURI_INTERNALS__={invoke:async(cmd,a={})=>{
      window.__pdcCalls.push(cmd);
      if(cmd==='read_theme'){if(!active)throw new Error('Base indisponible');return true;}
      if(cmd==='recovery_status')return {...window.__pdcRecoveryInitial};
      if(cmd==='retry_startup'){staged=false;if(window.__pdcCanRetry){active=true;return {ready:true,dark:true,canRecover:false,message:'Données ouvertes.'};}return {...window.__pdcRecoveryInitial};}
      if(cmd==='list_backups'){if(window.__pdcFailList)throw new Error('Dossier inaccessible');return [copy,raw];}
      if(cmd==='preview_local_backup'||cmd==='preview_external_backup'){
        if(window.__pdcBadBackup)throw new Error('Sauvegarde endommagée');
        if(cmd==='preview_external_backup'&&window.__pdcCancelExternal)return null;
        staged=true;return {...preview,preview:{...preview.preview,source:cmd==='preview_external_backup'?'Externe.plcbackup':copy.id}};
      }
      if(cmd==='cancel_restore'){staged=false;return null;}
      if(cmd==='recover_from_backup'){
        window.__pdcRecoveryCount++;
        if(!staged||a.ticket!==42||!a.confirmed)throw new Error('Aperçu expiré');
        if(window.__pdcFailRecover)throw new Error('Récupération non terminée : copie impossible.');
        if(active)throw new Error('Déjà ouvert');
        active=true;staged=false;return {dark:true,originalArchive:raw.id};
      }
      if(cmd==='recover_empty'){
        window.__pdcEmptyCount++;
        if(a.confirmation!=='VIDE'||staged||active)throw new Error('Confirmation incorrecte');
        active=true;return {dark:false,originalArchive:raw.id};
      }
      if(cmd==='school_year_overview')return {year:2026,classes:1,active:2,retired:1,groups:1,relations:1,rooms:2,plans:3};
      throw new Error('Commande inattendue : '+cmd);
    }};
  });
});

test('base indisponible : aperçu contrôlé, annulation et récupération confirmée après échec',async({page})=>{
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('/');
  const screen=page.getByRole('region',{name:'Récupération d’urgence'});
  await expect(screen.getByRole('heading',{name:'Récupération d’urgence'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Mes classes',exact:true})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Paramètres',exact:true})).toHaveCount(0);
  await expect(screen.getByText('1 copie(s) brute(s)',{exact:false})).toBeVisible();
  await expect(screen.getByRole('button',{name:'Examiner recovery-original-20261229-100000-000000000'})).toHaveCount(0);
  await screen.getByRole('button',{name:'Examiner daily-2026-12-29.sqlite3'}).click();
  const preview=screen.getByRole('region',{name:'Aperçu de la sauvegarde'});
  await expect(preview.getByText('6e Fictive',{exact:true})).toBeVisible();
  await expect(preview.getByText('Année scolaire : 2026–2027',{exact:false})).toBeVisible();
  await expect(preview.getByRole('button',{name:'Restaurer cette sauvegarde'})).toBeDisabled();
  await preview.getByRole('button',{name:'Annuler',exact:true}).click();
  expect(await page.evaluate(()=>window.__pdcRecoveryCount)).toBe(0);
  await page.evaluate(()=>window.__pdcCancelExternal=true);
  await screen.getByRole('button',{name:'Choisir une sauvegarde externe'}).click();
  await expect(preview).toHaveCount(0);
  await page.evaluate(()=>{window.__pdcCancelExternal=false;window.__pdcBadBackup=true;});
  await screen.getByRole('button',{name:'Choisir une sauvegarde externe'}).click();
  await expect(screen.getByText('Sauvegarde endommagée',{exact:true})).toBeVisible();
  await expect(preview).toHaveCount(0);
  await page.evaluate(()=>window.__pdcBadBackup=false);
  await screen.getByRole('button',{name:'Choisir une sauvegarde externe'}).click();
  await expect(preview.getByText('Externe.plcbackup',{exact:true})).toBeVisible();
  await preview.getByLabel('Je souhaite remplacer la base indisponible par cette sauvegarde.').check();
  await page.evaluate(()=>window.__pdcFailRecover=true);
  await preview.getByRole('button',{name:'Restaurer cette sauvegarde'}).click();
  await expect(screen.getByText('Récupération non terminée : copie impossible.')).toBeVisible();
  await expect(preview).toBeVisible();
  await page.evaluate(()=>window.__pdcFailRecover=false);
  await preview.getByRole('button',{name:'Restaurer cette sauvegarde'}).click();
  await expect(screen.getByRole('heading',{name:'Récupération terminée'})).toBeVisible();
  await expect(screen.getByText('recovery-original-20261229-100000-000000000',{exact:true})).toBeVisible();
  await expect(screen.getByText('Les sauvegardes existantes n’ont pas été remplacées.')).toBeVisible();
  await screen.getByRole('button',{name:'Ouvrir Plans de classe'}).click();
  await expect(page.getByRole('button',{name:'Mes classes',exact:true})).toBeVisible();
  expect(await page.evaluate(()=>window.__pdcRecoveryCount)).toBe(2);
  expect(errors).toEqual([]);
});

test('instance verrouillée ou version incompatible : aucune option destructive, réessayer seulement',async({page})=>{
  await page.goto('/?mode=blocked');
  const screen=page.getByRole('region',{name:'Récupération d’urgence'});
  await expect(screen.getByText('Plans de classe est déjà ouvert.')).toBeVisible();
  await expect(screen.getByRole('button',{name:'Choisir une sauvegarde externe'})).toHaveCount(0);
  await expect(screen.getByRole('button',{name:'Repartir avec une base vide'})).toHaveCount(0);
  expect(await page.evaluate(()=>window.__pdcCalls.includes('list_backups'))).toBe(false);
  await page.evaluate(()=>window.__pdcCanRetry=true);
  await screen.getByRole('button',{name:'Réessayer l’ouverture'}).click();
  await expect(page.getByRole('button',{name:'Mes classes',exact:true})).toBeVisible();
  expect(await page.evaluate(()=>window.__pdcRecoveryCount)).toBe(0);
});

test('nouveau départ : confirmation distincte, sauvegardes inaccessibles et annulation',async({page})=>{
  await page.goto('/?mode=missing');
  const screen=page.getByRole('region',{name:'Récupération d’urgence'});
  await expect(screen.getByText('Impossible de lire les copies internes : Dossier inaccessible')).toBeVisible();
  await expect(screen.getByRole('button',{name:'Choisir une sauvegarde externe'})).toBeEnabled();
  await screen.getByRole('button',{name:'Repartir avec une base vide'}).click();
  const confirm=screen.getByRole('button',{name:'Créer une base vide'});
  await screen.getByLabel('Confirmation du nouveau départ').fill('SUPPRIMER');
  await expect(confirm).toBeDisabled();
  await screen.getByRole('button',{name:'Annuler',exact:true}).click();
  expect(await page.evaluate(()=>window.__pdcEmptyCount)).toBe(0);
  await screen.getByRole('button',{name:'Repartir avec une base vide'}).click();
  await screen.getByLabel('Confirmation du nouveau départ').fill('VIDE');
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(screen.getByRole('heading',{name:'Récupération terminée'})).toBeVisible();
  await screen.getByRole('button',{name:'Ouvrir Plans de classe'}).click();
  await expect(page.getByRole('button',{name:'Mes classes',exact:true})).toBeVisible();
  expect(await page.evaluate(()=>window.__pdcEmptyCount)).toBe(1);
});
