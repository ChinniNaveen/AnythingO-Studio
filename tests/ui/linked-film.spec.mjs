import {test, expect} from '@playwright/test';
test('opening a film workflow offers the linked storyboard and loads that project', async ({page}) => {
 await page.addInitScript(() => {
  localStorage.setItem('flows-simple-view','on'); localStorage.removeItem('anythingoflow-autosave');
  const project='D:\\The-Last-Light-Project\\project.json';
  const flow={name:'The Last Light review',filmProject:project,nodes:[{id:'choose',type:'step',position:{x:0,y:0},data:{title:'Choose scene',stepType:'screen',execution:{fields:[{name:'scene',type:'choice',label:'Scene',options:'All scenes,14',value:'All scenes'}]}}},{id:'done',type:'step',position:{x:250,y:0},data:{title:'Done',stepType:'output',execution:{action:'output'}}}],edges:[{id:'e',source:'choose',target:'done'}]};
  window.projectRead='';window.desktop={recentFiles:async()=>[{name:'Film review',path:'C:\\film.flow',missing:false}],openRecent:async()=>JSON.stringify(flow),movieStatus:async()=>({editorReady:true,mediaReady:true,exportReady:true}),filmBoardRead:async p=>{window.projectRead=p;return {name:'The Last Light',root:'D:\\The-Last-Light-Project',shots:[],cast:[],sets:[],scenes:[],problems:[],counts:{},steps:{},look:{},bible:{characters:{},locations:{}}}}};
 });
 await page.goto('/'); await page.getByRole('button',{name:'Film review'}).click();
 await expect(page.getByRole('heading',{name:'The Last Light review'})).toBeVisible();
 await page.getByRole('button',{name:'Open film storyboard'}).click();
 await expect.poll(()=>page.evaluate(()=>window.projectRead)).toBe('D:\\The-Last-Light-Project\\project.json');
 await expect(page.getByRole('tab',{name:'Storyboard'})).toHaveAttribute('aria-selected','true');
});