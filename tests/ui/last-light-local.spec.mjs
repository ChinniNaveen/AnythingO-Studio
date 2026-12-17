import {test, expect} from '@playwright/test';
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
const base='D:/The-Last-Light-Project/flows';
test('Last Light flow selects a scene and displays its actual storyboard report', async ({page}) => {
 test.skip(!fs.existsSync(`${base}/The-Last-Light-complete-storyboard.flow`), 'Last Light project is not installed on this machine');
 const flow=fs.readFileSync(`${base}/The-Last-Light-complete-storyboard.flow`,'utf8');
 const report=execFileSync(process.execPath,[`${base}/storyboard-review.mjs`,"14 - The Tanker (Naveen's cards)"],{encoding:'utf8'});
 await page.addInitScript(({flow,report}) => {
  localStorage.setItem('flows-simple-view','on');localStorage.removeItem('anythingoflow-autosave');
  window.ranArgs=[];window.desktop={recentFiles:async()=>[{name:'Last Light',path:'C:\\last-light.flow',missing:false}],openRecent:async()=>flow,
   onCommandOutput:()=>()=>{},runCommand:async(_id,config)=>{window.ranArgs=config.args;return {stdout:report,stderr:'',exitCode:0}},cancelHttp:async()=>{}};
 },{flow,report});
 await page.goto('/');await page.getByRole('button',{name:'Last Light',exact:true}).click();
 const scene=page.getByRole('combobox',{name:'Which scene?'});await scene.click();await page.getByRole('option',{name:"14 - The Tanker (Naveen's cards)"}).click();
 page.once('dialog',d=>d.accept());await page.locator('.simple-form').getByRole('button',{name:'Make',exact:true}).click();
 await expect(page.getByText(/SCENE 14 — The Tanker/)).toBeVisible();
 await expect(page.getByRole('button',{name:'Open film storyboard'})).toBeVisible();
 await expect.poll(()=>page.evaluate(()=>window.ranArgs[1])).toBe("14 - The Tanker (Naveen's cards)");
});