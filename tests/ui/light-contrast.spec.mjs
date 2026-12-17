import {test,expect} from '@playwright/test';
test('light mode pairs readable backgrounds with the reported controls',async({page})=>{
 await page.addInitScript(()=>{window.desktop={studioStatus:async()=>({tools:[{id:'comfy',name:'ComfyUI',running:true}]}),movieStatus:async()=>({})};localStorage.setItem('flows-theme','light')});
 await page.goto('/');
 const readable=async(locator)=>{
  await expect(locator).toBeVisible();
  const ratio=await locator.evaluate(el=>{
   const luminance=rgb=>rgb.match(/[\d.]+/g).slice(0,3).map(Number).map(n=>n/255).map(n=>n<=0.04045?n/12.92:((n+0.055)/1.055)**2.4).reduce((v,n,i)=>v+n*[.2126,.7152,.0722][i],0);
   const s=getComputedStyle(el),a=luminance(s.color);
   // A gold primary button paints a gradient with a transparent background colour: check the text against every stop.
   // Plain text with no background of its own sits on the nearest parent that has one.
   let back=el;while(back.parentElement&&getComputedStyle(back).backgroundColor==='rgba(0, 0, 0, 0)'&&!/gradient/.test(getComputedStyle(back).backgroundImage))back=back.parentElement;
   const bs=getComputedStyle(back);
   const stops=bs.backgroundColor==='rgba(0, 0, 0, 0)'&&/gradient/.test(bs.backgroundImage)?bs.backgroundImage.match(/rgba?\([^)]*\)/g):[bs.backgroundColor];
   return Math.min(...stops.map(stop=>{const b=luminance(stop);return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);}));
  });expect(ratio).toBeGreaterThanOrEqual(4.5);
 };
 await page.getByRole('button',{name:'Steps',exact:true}).click();
 await readable(page.getByRole('button',{name:/Quick start/i}).first());
 await page.getByRole('button',{name:'Hide inspector'}).click();
 await readable(page.getByRole('button',{name:'Show inspector'}));
 await page.getByRole('button',{name:'Image & Video',exact:true}).click();
 await readable(page.getByRole('button',{name:'Create a picture from text'}));
 await readable(page.getByRole('button',{name:'Choose a picture'}));
 await page.getByRole('button',{name:'Films',exact:true}).click();
 await readable(page.getByRole('button',{name:'Open a film'}));
 await page.getByRole('button',{name:'Editor',exact:true}).click();
 await readable(page.getByText('Video editor',{exact:true})); // the Editor tab is Studio Cut (#94)
});
