import {test, expect} from '@playwright/test';
test('film workspace adds a scene, finds it, and opens character profiles', async ({page}) => {
 await page.addInitScript(() => {
  const board={name:'Film',root:'D:\\film',description:'A rainy night.',shots:[],cast:[{key:'surya',name:'Surya',image:null,description:'Black hoodie',voice:{status:'picked',pick:'Voice A'},scenes:[]}],sets:[],scenes:[],problems:[],counts:{},steps:{},look:{},bible:{characters:{},locations:{}}};
  const flow={name:'Film review',filmProject:'D:\\\\film',nodes:[{id:'start',type:'step',position:{x:0,y:0},data:{title:'Start',stepType:'start',execution:{variables:[]}}},{id:'done',type:'step',position:{x:200,y:0},data:{title:'Done',stepType:'output',execution:{action:'output'}}}],edges:[{id:'e',source:'start',target:'done'}]}; window.desktop={recentFiles:async()=>[{name:'Film review',path:'C:\\\\film.flow',missing:false}],openRecent:async()=>JSON.stringify(flow),movieStatus:async()=>({}),filmBoardRead:async()=>board,filmBoardUpdateDetails:async change=>{if(change.moveScene){const {scene,beforeScene}=change.moveScene;const item=board.scenes.find(s=>s.scene===scene);board.scenes=board.scenes.filter(s=>s.scene!==scene);board.scenes.splice(beforeScene==null?board.scenes.length:board.scenes.findIndex(s=>s.scene===beforeScene),0,item);}if(change.scene){let x=change.scene;board.scenes.push({scene:x.id,title:x.title,total:1,seconds:0,story:1,video:0,done:0});board.shots.push({id:x.id+'.1',number:x.id+'.1',scene:x.id,title:'First shot',action:x.action,characters:'',lines:[],speakers:[],otherStills:[],takes:[],steps:{},stage:'story'})}if(change.shot){const x={...change.shot,suffix:change.shot.suffix || '2'};board.shots.push({id:x.scene+'.'+x.suffix,number:x.scene+'.'+x.suffix,scene:x.scene,title:x.title,action:x.action,characters:'',lines:[],speakers:[],otherStills:[],takes:[],steps:{},stage:'story'});board.scenes.find(s=>s.scene===x.scene).total++} if(change.character){let c=board.cast.find(c=>c.key===change.character.key);if(c){c.description=[change.character.subject,change.character.hair,change.character.wardrobe].filter(Boolean).join(', ');c.profileEmotion=change.character.profileEmotion}} return structuredClone(board)}};
  localStorage.setItem('flows-simple-view','on'); localStorage.removeItem('anythingoflow-autosave'); localStorage.setItem('flows-film-folder','D:\\film');
 });
 await page.goto('/');
 await page.getByRole('button',{name:'Film review'}).click(); await page.getByRole('button',{name:'Open film storyboard'}).click();
 await expect(page.getByText('A rainy night.')).toBeVisible();
 await page.getByRole('button',{name:'Add scene'}).click();
 await page.getByLabel('Scene number').fill('23');
 await page.getByLabel('Scene title').fill('Night escape');
 await page.getByLabel('What happens?').fill('They run through the rain.');
 await page.getByRole('dialog',{name:'Add a scene'}).getByRole('button',{name:'Save'}).click();
 await expect(page.getByText('Scene 23 · Night escape')).toBeVisible();
 await page.getByRole('button',{name:'Add scene'}).click();
 await page.getByLabel('Scene number').fill('24'); await page.getByLabel('Scene title').fill('Dawn'); await page.getByLabel('What happens?').fill('They reach safety.');
 await page.getByRole('dialog',{name:'Add a scene'}).getByRole('button',{name:'Save'}).click();
 const sceneLinks=page.getByRole('complementary',{name:'Scenes'}).locator('.scene-nav-row > a');
 await expect(page.getByRole('button',{name:/Move scene .* (up|down)/})).toHaveCount(0);
 await page.getByRole('button',{name:'Reorder scene 23',exact:true}).focus(); await page.keyboard.press('ArrowDown');
 await expect(sceneLinks.first()).toContainText('Dawn');
 await page.getByRole('button',{name:'Reorder scene 23',exact:true}).focus(); await page.keyboard.press('ArrowUp');
 await expect(sceneLinks.first()).toContainText('Night escape');
 const destination=page.locator('.scene-nav-row').first();const rect=await destination.boundingBox();
 await destination.dispatchEvent('drop',{dataTransfer:await page.evaluateHandle(()=>{const d=new DataTransfer();d.setData('application/x-flows-scene','24');return d;}),clientY:rect.y+1});
 await expect(sceneLinks.first()).toContainText('Dawn');

 const search = page.getByLabel('Search your storyboard'); await expect.poll(async () => (await search.boundingBox()).height).toBeLessThan(60); await search.fill('Night escape');
 await expect(page.getByText('Scene 23 · Night escape')).toBeVisible();
 await page.getByRole('button',{name:'Add shot to scene 23'}).click();  await page.getByLabel('Shot title').fill('Running'); await page.getByRole('dialog',{name:'Add shot to scene 23'}).getByRole('button',{name:'Save'}).click(); await expect(page.getByText('Shot 2', {exact:true})).toBeVisible(); await page.getByRole('tab',{name:'Characters'}).click();
 await expect(page.getByRole('heading',{name:'Surya'})).toBeVisible();
 await expect(page.getByText('Voice A')).toBeVisible(); await expect(page.getByRole('button',{name:'Send to CapCut'})).toHaveCount(0); await page.getByRole('button',{name:'Edit character'}).click(); await page.getByLabel('Subject').fill('Rain-soaked black hoodie'); await page.getByLabel('Personality and emotions').fill('Urgent and protective'); await page.getByRole('dialog',{name:'Edit character'}).getByRole('button',{name:'Save'}).click(); await expect(page.getByText('Rain-soaked black hoodie')).toBeVisible(); await expect(page.getByText('Urgent and protective')).toBeVisible();
});





