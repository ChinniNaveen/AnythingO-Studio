import { test, expect } from '@playwright/test';
test.use({channel:'chrome'});
test('3D studio keeps viewport visible while switching work sections', async ({page})=>{
 await page.setViewportSize({width:1440,height:900}); await page.goto('/');
 await page.getByRole('button',{name:'3D Studio',exact:true}).click();
 const viewport=page.getByLabel('Interactive 3D scene'); await expect(viewport).toBeVisible();
 for(const section of ['Scene','Characters','Assets','Shots','Render','Storyboard']) {
   await page.getByRole('button',{name:section,exact:true}).click();
   await expect(viewport).toBeVisible(); await expect(page.getByRole('button',{name:section,exact:true})).toHaveAttribute('aria-pressed','true'); await expect(page.locator('.ss-panel-container')).toBeVisible(); if(section==='Scene') await expect(page.getByLabel('Scene title')).toBeVisible(); if(section==='Characters') await expect(page.getByLabel('Character 1 name')).toBeVisible(); if(section==='Assets') await expect(page.getByText('Props and blocking')).toBeVisible(); if(section==='Shots') await expect(page.getByLabel('Shot 1 name')).toBeVisible(); if(section==='Render') await expect(page.getByText('Render 3D scene',{exact:true})).toBeVisible(); if(section==='Storyboard') await expect(page.getByText('Storyboard sketch',{exact:true})).toBeVisible();
 }
 await page.getByRole('button',{name:'Storyboard',exact:true}).click(); await page.screenshot({path:'test-results/studio-workspace-new.png'});
 expect(await page.locator('.ss-body').evaluate(el=>el.scrollHeight<=el.clientHeight+1)).toBeTruthy();
});
