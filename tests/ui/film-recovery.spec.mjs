import { test, expect } from '@playwright/test';
test('story draft survives a reload with recovery enabled', async ({page}) => {
 await page.addInitScript(() => localStorage.setItem('anythingoflow-autosave-enabled','true'));
 await page.goto('/tests/ui-fixtures/film-loading.html?tabs');
 await expect(page.getByRole('heading',{name:/Opening your film/})).toBeVisible();
 await page.evaluate(() => window.finishFilmLoad());
 await page.getByRole('tab',{name:'Story',exact:true}).click();
 await page.getByLabel('Your idea',{exact:true}).fill('A keeper meets a robot.');
 await page.getByRole('button',{name:'Create script',exact:true}).click();
 await page.evaluate(() => window.finishWriting());
 await expect(page.getByLabel('Review your script')).toHaveValue(/SCENE 1/);
 await page.reload();
 await expect(page.getByRole('heading',{name:/Opening your film/})).toBeVisible();
 await page.evaluate(() => window.finishFilmLoad());
 await page.getByRole('tab',{name:'Story',exact:true}).click();
 await expect(page.getByLabel('Your idea',{exact:true})).toHaveValue('A keeper meets a robot.');
 await expect(page.getByLabel('Review your script')).toHaveValue(/SCENE 1/);
});
test('chat hides the shot drawer and restores it when closed',async({page})=>{
 await page.goto('/tests/ui-fixtures/film-loading.html?large');
 await page.evaluate(()=>window.finishFilmLoad());
 await page.locator('.shot-tile').first().click();
 await expect(page.locator('.shot-drawer')).toBeVisible();
 await page.evaluate(()=>document.getElementById('root').className='app chat-open');
 await expect(page.locator('.shot-drawer')).toBeHidden();
 await page.evaluate(()=>document.getElementById('root').className='app');
 await expect(page.locator('.shot-drawer')).toBeVisible();
});

test('unsaved film writing reaches the close warning and can save recovery',async({page})=>{
 await page.goto('/tests/ui-fixtures/film-loading.html?tabs');
 await expect(page.getByRole('heading',{name:/Opening your film/})).toBeVisible();
 await page.evaluate(()=>window.finishFilmLoad());
 await page.getByRole('tab',{name:'Story',exact:true}).click();
 await page.getByLabel('Your idea',{exact:true}).fill('Protect this draft');
 await expect.poll(()=>page.evaluate(()=>window.filmCloseState.dirty)).toBe(true);
 await page.getByRole('button',{name:'Create script',exact:true}).click();
 await expect.poll(()=>page.evaluate(()=>window.filmCloseState.running)).toBe(true);
 await page.evaluate(()=>window.finishWriting());
 await expect.poll(()=>page.evaluate(()=>window.filmCloseState.running)).toBe(false);
 expect(await page.evaluate(()=>window.filmCloseState.save())).toBe(true);
 await expect.poll(()=>page.evaluate(()=>window.filmCloseState.dirty)).toBe(false);
 expect(await page.evaluate(()=>localStorage.getItem('anythingoflow-film-drafts'))).toContain('Protect this draft');
});
