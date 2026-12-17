import {test,expect} from '@playwright/test';
test('picture quality modes are visible before rendering and explain final availability',async({page})=>{
 await page.addInitScript(()=>{window.desktop={};});
 await page.goto('/');
 await page.getByRole('button',{name:'Image & Video',exact:true}).click();
 await page.getByRole('button',{name:'Create a picture from text'}).click();
 await expect(page.getByRole('group',{name:'Picture quality'}).getByRole('button',{name:'Final',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'High detail',exact:true}).click();
 await expect(page.getByRole('button',{name:'Render high detail',exact:true})).toBeDisabled();
 await expect(page.getByText('Make and select an edited version first.',{exact:true})).toBeVisible();
 await expect(page.getByText(/this does not upscale the picture/)).toBeVisible();
});

test('picture selection and preview have separate clickable positions',async({page})=>{
 await page.addInitScript(()=>{window.desktop={pickFiles:async()=>[{path:'test.png'}],pictureEditUpload:async()=>({filename:'test.png',type:'input'})};});
 await page.goto('/');
 await page.getByRole('button',{name:'Image & Video',exact:true}).click();
 await page.getByRole('button',{name:'Choose a picture',exact:true}).click();
 const change=page.getByRole('button',{name:'Change picture',exact:true});
 const preview=page.getByRole('button',{name:'Open Your picture preview',exact:true});
 await expect(change).toBeVisible();await expect(preview).toBeVisible();
 const a=await change.boundingBox(), b=await preview.boundingBox();
 expect(a.x+a.width<=b.x || b.x+b.width<=a.x || a.y+a.height<=b.y || b.y+b.height<=a.y).toBeTruthy();
 await preview.click();
 await expect(page.getByRole('dialog',{name:'Your picture preview',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Close preview',exact:true}).click();
 await expect(change).toBeVisible();
});
