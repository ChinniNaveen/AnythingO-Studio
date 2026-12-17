import {test, expect} from '@playwright/test';
const flow = (name) => ({name, nodes:[{id:'input',type:'step',position:{x:0,y:0},data:{title:'Your text',stepType:'input',details:[],files:[],execution:{action:'text',text:'Hello'}}}],edges:[]});
async function setup(page, behavior) {
 await page.addInitScript(({behavior, old}) => {
   localStorage.setItem('anythingoflow-autosave', JSON.stringify(old));
   localStorage.setItem('flows-simple-view', 'on');
   window.desktop = {
     recentFiles: async () => [{name:'Requested flow', path:'C:\\flows\\requested.flow', folder:'C:\\flows', missing:false, modified:1700000000000}],
     openRecent: async () => { if(behavior==='cancel') return null; if(behavior==='failure') throw new Error('Could not read file'); if(behavior==='invalid') return '{invalid'; return JSON.stringify({name:'Requested workflow',nodes:[{id:'input',type:'step',position:{x:0,y:0},data:{title:'New prompt',stepType:'input',details:[],files:[],execution:{action:'text',text:'Hello'}}}],edges:[]}); },
     openWorkflow: async () => null,
   };
 }, {behavior, old:flow('Previous workflow')});
 await page.goto('/');
 await expect(page.getByRole('button',{name:/Requested flow/})).toBeVisible();
}
test('cancelling a recent file does not show the previous flow', async ({page}) => {
 await setup(page,'cancel');
 await page.getByRole('button',{name:/Requested flow/}).click();
 await expect(page.getByRole('button',{name:/Requested flow/})).toBeVisible();
 await expect(page.getByRole('heading',{name:'Previous workflow'})).toHaveCount(0);
});
test('failed or invalid recent files keep the start screen open', async ({page}) => {
 for(const behavior of ['failure','invalid']) {
  await setup(page,behavior); page.once('dialog', d => d.accept());
  await page.getByRole('button',{name:/Requested flow/}).click();
  await expect(page.getByRole('button',{name:/Requested flow/})).toBeVisible();
  await expect(page.getByRole('alert').filter({hasText:'Could not open workflow'})).toBeVisible();
 }
});
test('opening a recent file successfully shows the requested flow', async ({page}) => {
 await setup(page,'success'); page.once('dialog', d => d.accept());
 await page.getByRole('button',{name:/Requested flow/}).click();
 await expect(page.getByRole('heading',{name:'Requested workflow'})).toBeVisible();
});
test('cancelling the file chooser does not show the previous flow', async ({page}) => {
 await setup(page,'success'); page.once('dialog', d => d.accept());
 await page.getByRole('button',{name:'Open my own flow'}).click();
 await expect(page.getByRole('button',{name:/Requested flow/})).toBeVisible();
});