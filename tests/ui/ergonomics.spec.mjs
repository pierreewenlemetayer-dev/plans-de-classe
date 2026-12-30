import {test,expect} from '@playwright/test';
import {makeTemplate,size} from '../../src/rooms.ts';

const layout=makeTemplate('doubleRows',4,4);
const extreme='NomFictifSansEspaces'.repeat(9);
const firstNames=['Alice','Basile','Camille','Dorian','Éléonore','François','Gabrielle','Hugo','Inès','Jean-Baptiste','Karim','Louise','Maël','Nour','Océane','Paul'];
const students=Array.from({length:32},(_,i)=>({id:i+1,classId:1,firstName:i===31?'Prénom-Composé-Très-Long':firstNames[i%16],lastName:i===31?extreme:'Exemple '+(i+1),active:true,sex:i%2?'boy':'girl',placement:'free',talk:'ordinary',solo:'free'}));
const entries=layout.items.flatMap(item=>item.seats.map((_,j)=>item.id+':'+j)).map((seatKey,i)=>({studentId:i+1,seatKey,locked:false}));
const plan={id:1,classId:1,roomId:1,groupId:null,number:1,name:'P1',createdAt:'2026-12-30T12:00:00Z',validatedAt:null,layout,students,entries,settings:{occupation:'spread',talkative:true,mixedPairs:false,generalMix:false,renewal:true},stale:false};
const classes=Array.from({length:20},(_,i)=>({id:i+1,name:i===19?extreme:'6e '+String.fromCharCode(65+i),activeCount:i===0?32:0}));
// Same room rotated clockwise: its board is on the right, with unchanged seat IDs.
const lateral={...layout,width:layout.height,height:layout.width,items:layout.items.map(i=>{
  const [w,h]=size(i.kind,i.rotation);
  return {...i,x:layout.height-i.y-h,y:i.x,rotation:(i.rotation+1)%4};
})};
const rooms=[{id:1,name:'204',layout,canUndo:false,canRedo:false},{id:2,name:extreme,layout:lateral,canUndo:false,canRedo:false}];

test.beforeEach(async({page})=>{
  await page.addInitScript(({classes,rooms,plan,extreme})=>{
    let dark=new URLSearchParams(location.search).get('theme')==='dark';
    let plans=[plan,{...plan,id:2,roomId:2,layout:rooms[1].layout}],rows=plan.students,groups=[{id:1,classId:1,name:extreme,memberIds:[1,2]}];
    const clone=v=>JSON.parse(JSON.stringify(v));
    const callbacks=new Map();let sequence=0;
    window.__destroyCount=0;
    window.__TAURI_INTERNALS__={
      metadata:{currentWindow:{label:'main'}},
      transformCallback:callback=>{const id=++sequence;callbacks.set(id,callback);return id;},
      invoke:async(cmd,a={})=>{
      switch(cmd){
        case 'plugin:event|listen':if(a.event==='tauri://close-requested'){window.__requestClose=()=>callbacks.get(a.handler)({event:a.event,id:1,payload:null});}return 1;
        case 'plugin:window|destroy':window.__destroyCount++;return null;
        case 'read_theme':return dark;
        case 'write_theme':dark=a.dark;return null;
        case 'list_classes':return clone(classes);
        case 'list_rooms':return clone(rooms);
        case 'list_students':return clone(a.classId===1?rows:[]);
        case 'list_groups':return clone(a.classId===1?groups:[]);
        case 'list_relations':return [];
        case 'list_plan_history':return [];
        case 'list_plans':return clone(plans.map(({layout,students,entries,settings,stale,...s})=>s));
        case 'get_plan':return clone(plans.find(p=>p.id===a.id));
        case 'save_plan':{const p=plans.find(p=>p.id===a.id);Object.assign(p,{name:a.name,settings:a.settings,entries:a.entries});return {value:clone(p),warning:null};}
        case 'rename_class':classes.find(c=>c.id===a.id).name=a.name;return {value:null,warning:null};
        case 'school_year_overview':return {year:2026,classes:20,active:32,retired:0,groups:1,rooms:2,plans:1,relations:0};
        case 'list_backups':return [{id:'recovery-original-20261229-100000-000000000',kind:'recoveryOriginal',modified:'2026-12-29T10:00:00+01:00',size:23000}];
        case 'cancel_restore':return null;
        case 'export_document':window.__exportStarted=true;await new Promise(resolve=>window.__finishExport=resolve);return 'plan-fictif.png';
        default:throw new Error('Commande inattendue : '+cmd);
      }
    }};
  },{classes,rooms,plan,extreme});
});
async function open(page,name){await page.getByRole('button',{name,exact:true}).click();}
async function home(page){await open(page,'Plans de classe');await expect(page.getByRole('button',{name:'Mes classes',exact:true})).toBeVisible();}
async function width(page,label){const dimensions=await page.evaluate(()=>({body:Math.max(document.documentElement.scrollWidth,document.querySelector('.page-scroll')?.scrollWidth??0),window:innerWidth,scrollport:document.querySelector('.page-scroll')?.clientWidth,over:[...document.querySelectorAll('main *')].filter(e=>e.getBoundingClientRect().right>innerWidth+2&&getComputedStyle(e).position!=='absolute'&&!e.closest('.table-wrap,.canvas-scroll,nav,.history-scroll,.class-list,.preview-table')).map(e=>[e.tagName,e.className?.toString().slice(0,100),Math.round(e.getBoundingClientRect().right)]).slice(0,12)}));expect(dimensions.body,label+' '+JSON.stringify(dimensions.over)).toBeLessThanOrEqual(dimensions.window+1);if(dimensions.scrollport!=null)expect(await page.locator('.page-scroll').evaluate(e=>e.scrollWidth-e.clientWidth),label+' : largeur de la rubrique').toBeLessThanOrEqual(1);}
for(const theme of ['light','dark']){
  test('fenêtre minimale et données longues — '+theme,async({page},info)=>{
    await page.setViewportSize({width:640,height:480});
    await page.goto('/?theme='+theme);
    await open(page,'Mes classes');await expect(page.getByRole('table').getByRole('row')).toHaveCount(33);
    await width(page,'classes');await page.screenshot({path:info.outputPath('classes.png')});
    await page.getByRole('button',{name:/Ouvrir la fiche de Prénom-Composé-Très-Long/}).click();
    await width(page,'fiche');await page.screenshot({path:info.outputPath('fiche.png')});
    await home(page);await open(page,'Mes salles');await expect(page.getByRole('group',{name:'Disposition de la salle'})).toBeVisible();
    await width(page,'salles');await page.screenshot({path:info.outputPath('salle.png')});
    await home(page);await open(page,'Mes plans de classe');
    await page.getByRole('button',{name:'P1 Brouillon'}).click();await expect(page.getByText('32 / 32 élèves placés')).toBeVisible();
    await width(page,'plan');await page.getByRole('group',{name:'Plan de classe'}).scrollIntoViewIfNeeded();
    await page.screenshot({path:info.outputPath('plan.png')});
    await page.getByRole('button',{name:'Imprimer / exporter / projeter'}).click();
    await expect(page.getByRole('region',{name:'Impression et export'})).toBeVisible();
    await width(page,'documents');
    await expect(page.getByRole('heading',{name:'Impression et export'})).toBeFocused();
    await open(page,'Fermer');
    await expect(page.getByRole('button',{name:'Imprimer / exporter / projeter'})).toBeFocused();
    await home(page);await open(page,'Paramètres');await expect(page.getByText('Année actuelle : 2026–2027')).toBeVisible();
    await width(page,'paramètres');await page.screenshot({path:info.outputPath('parametres.png')});
  });
}
test('nom de classe non enregistré : quitter et changer de classe demandent confirmation',async({page})=>{
  await page.goto('/');await open(page,'Mes classes');await expect(page.getByRole('heading',{name:'6e A',exact:true})).toBeVisible();
  await open(page,'Renommer');await page.getByLabel('Nouveau nom').fill('Nom en cours');
  page.once('dialog',d=>d.dismiss());await open(page,'Plans de classe');
  await expect(page.getByLabel('Nouveau nom')).toHaveValue('Nom en cours');
  page.once('dialog',d=>d.dismiss());await page.getByRole('button',{name:'6e B 0 élèves'}).click();
  await expect(page.getByLabel('Nouveau nom')).toHaveValue('Nom en cours');
  page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'6e B 0 élèves'}).click();
  await expect(page.getByRole('heading',{name:'6e B',exact:true})).toBeVisible();
  await expect(page.getByLabel('Nouveau nom')).toHaveCount(0);
});

test('vue et export : tableau latéral, changement de point de vue, retour protégé pendant l’export',async({page},info)=>{
  await page.setViewportSize({width:1000,height:700});
  await page.goto('/?theme=dark');await open(page,'Mes plans de classe');
  await page.getByLabel('Salle',{exact:true}).selectOption('2');
  await page.getByRole('button',{name:'P1 Brouillon'}).click();
  await expect(page.getByText('32 / 32 élèves placés')).toBeVisible();
  const canvas=page.getByRole('group',{name:'Plan de classe'}),board=canvas.locator('.furniture.board');
  const boardPosition=()=>board.evaluate(e=>({top:parseFloat(e.style.top),height:parseFloat(e.style.height),width:parseFloat(e.style.width)}));
  const top=await boardPosition();expect(top.top).toBeLessThan(10);expect(top.width).toBeGreaterThan(top.height);
  await page.getByLabel('Vue du plan').selectOption('teacher');
  expect((await boardPosition()).top).toBeGreaterThan(85);
  await page.getByLabel('Vue du plan').selectOption('pupil');
  expect((await boardPosition()).top).toBeCloseTo(top.top);
  await width(page,'plan latéral');
  await canvas.scrollIntoViewIfNeeded();
  await page.screenshot({path:info.outputPath('plan-1000x700.png')});
  for(const name of ['Plans de classe','Paramètres'])await expect(page.getByRole('button',{name,exact:true})).toBeInViewport();
  await expect(page.locator('footer')).toBeInViewport();
  await open(page,'Imprimer / exporter / projeter');
  await expect(page.getByRole('heading',{name:'Impression et export'})).toBeFocused();
  await open(page,'Exporter PNG');
  await expect.poll(()=>page.evaluate(()=>!!window.__exportStarted)).toBe(true);
  await open(page,'Plans de classe');
  await page.evaluate(()=>window.__requestClose());
  expect(await page.evaluate(()=>window.__destroyCount)).toBe(0);
  await expect(page.getByRole('heading',{name:'Impression et export'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Fermer',exact:true})).toBeDisabled();
  await page.evaluate(()=>window.__finishExport());
  await expect(page.getByText('Fichier enregistré : plan-fictif.png')).toBeVisible();
  await open(page,'Fermer');
  await expect(page.getByRole('button',{name:'Imprimer / exporter / projeter'})).toBeFocused();
  await home(page);
});

test('fermeture de fenêtre simulée : garde de saisie, annulation puis confirmation',async({page})=>{
  await page.goto('/');await open(page,'Mes classes');await expect(page.getByRole('heading',{name:'6e A',exact:true})).toBeVisible();
  await open(page,'Renommer');await page.getByLabel('Nouveau nom').fill('Nom à conserver');
  await expect.poll(()=>page.evaluate(()=>typeof window.__requestClose)).toBe('function');
  page.once('dialog',d=>d.dismiss());await page.evaluate(()=>window.__requestClose());
  expect(await page.evaluate(()=>window.__destroyCount)).toBe(0);
  await expect(page.getByLabel('Nouveau nom')).toHaveValue('Nom à conserver');
  page.once('dialog',d=>d.accept());await page.evaluate(()=>window.__requestClose());
  expect(await page.evaluate(()=>window.__destroyCount)).toBe(1);
});
