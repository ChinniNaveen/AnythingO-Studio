import {test,expect} from '@playwright/test';
for(const theme of ['light','dark']) test('Picture edit prompt and preview in '+theme,async({page})=>{
 await page.addInitScript(t=>{localStorage.setItem('flows-theme',t);window.desktop={pickFiles:async()=>[{path:'sample.png'}],pictureEditUpload:async()=>({filename:'sample.png',type:'input'})}},theme);
 await page.goto('/'); await page.getByRole('button',{name:'Image & Video',exact:true}).click();
 await page.getByRole('button',{name:'Choose a picture',exact:true}).click();
 const prompt=page.locator('#pe-instruction-text');
 const contrast=await prompt.evaluate(el=>{
 const lum=s=>s.match(/[\d.]+/g).slice(0,3).map(Number).map(n=>n/255).map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4).reduce((sum,n,i)=>sum+n*[.2126,.7152,.0722][i],0);
 const bg=lum(getComputedStyle(el).backgroundColor);return [getComputedStyle(el).color,getComputedStyle(el,'::placeholder').color].map(s=>(Math.max(bg,lum(s))+.05)/(Math.min(bg,lum(s))+.05));
 });expect(Math.min(...contrast)).toBeGreaterThanOrEqual(4.5);
 await prompt.fill('Add rain');await page.getByRole('button',{name:'High detail',exact:true}).click();
 await expect(page.getByRole('button',{name:'High detail',exact:true})).toHaveAttribute('aria-pressed','true');
 await page.getByRole('button',{name:'Open Your picture preview'}).click();await page.keyboard.press('Escape');
 await expect(prompt).toHaveValue('Add rain');
});
