import {test,expect} from '@playwright/test';
for (const width of [1024,1400,1920]) test(`current toolbar fits ${width}px and menus exclude each other`,async({page})=>{
 await page.setViewportSize({width,height:900}); await page.goto('/');
 const file=page.getByRole('button',{name:'File',exact:true}), settings=page.getByRole('button',{name:'Settings',exact:true});
 await file.click(); await expect(file).toHaveAttribute('aria-expanded','true');
 await settings.click(); await expect(file).toHaveAttribute('aria-expanded','false');
 const box=await page.getByRole('group',{name:'Settings',exact:true}).boundingBox();
 expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x+box.width).toBeLessThanOrEqual(width); expect(box.y+box.height).toBeLessThanOrEqual(900);
 await page.keyboard.press('Escape'); await expect(settings).toHaveAttribute('aria-expanded','false');
});
for (const theme of ['Light','Dark']) test(`current ${theme} theme and guide work`,async({page})=>{
 const errors=[]; page.on('pageerror',e=>errors.push(e.message)); await page.goto('/');
 await page.getByRole('button',{name:'Settings',exact:true}).click();
 await page.getByRole('button',{name:theme,exact:true}).click(); await expect(page.locator('.app')).toHaveClass(new RegExp(theme.toLowerCase()));
 await page.reload(); await expect(page.locator('.app')).toHaveClass(new RegExp(theme.toLowerCase()));
 await page.getByRole('button',{name:'Guide',exact:true}).click();
 await expect(page.getByRole('dialog')).toBeVisible(); await page.getByLabel('Find guide topic').fill('saving');
 await expect(page.getByRole('navigation',{name:'Guide topics'}).getByRole('link')).toHaveCount(1);
 expect(errors).toEqual([]); await page.screenshot({path:`test-results/current-${theme}.png`});
});
