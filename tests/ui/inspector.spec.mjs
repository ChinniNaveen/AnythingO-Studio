import { test, expect } from '@playwright/test';
test('Inspector hides, returns and opens when a step is clicked', async ({page})=>{
 await page.addInitScript(()=>localStorage.setItem('anythingoflow-autosave',JSON.stringify({name:'Test',nodes:[{id:'a',type:'step',position:{x:0,y:0},data:{title:'My idea',stepType:'text',details:[],files:[]}}],edges:[]})));
 await page.goto('/');
 await page.getByRole('button',{name:'Steps',exact:true}).click();
 const panel=page.getByRole('complementary',{name:'Inspector',exact:true});
 await expect(panel).toBeVisible();
 const before=(await page.locator('main').boundingBox()).width;
 await page.getByRole('button',{name:'Hide inspector'}).click();
 await expect(panel).toBeHidden();
 expect((await page.locator('main').boundingBox()).width).toBeGreaterThan(before);
 await page.getByRole('button',{name:'Show inspector'}).click();
 await expect(panel).toBeVisible();
 await page.getByRole('button',{name:'Hide inspector'}).click();
 await page.locator('.react-flow__node').first().click();
 await expect(panel).toBeVisible();
});
