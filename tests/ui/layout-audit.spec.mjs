import { test, expect } from '@playwright/test';
for (const width of [1024, 1400, 1920]) {
 test(`header and settings fit at ${width}px`, async ({page}, testInfo) => {
  await page.setViewportSize({width,height:800});
  await page.goto('/');
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  const bounds=await page.getByRole('group',{name:'Settings',exact:true}).boundingBox();
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x+bounds.width).toBeLessThanOrEqual(width);
  expect(bounds.y+bounds.height).toBeLessThanOrEqual(800);
  const header=await page.locator('.header-right').boundingBox();
  expect(header.x+header.width).toBeLessThanOrEqual(width);
  await page.screenshot({path:testInfo.outputPath(`flows-audit-${width}.png`)});
 });
}

for (const theme of ['light','dark']) {
 test(`main dialogs and workspace navigation in ${theme} mode`,async ({page}, testInfo)=>{
  const errors=[]; page.on('pageerror',error=>errors.push(error.message));
  await page.addInitScript(theme=>localStorage.setItem('flows-theme',theme),theme);
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.goto('/');
  await page.getByRole('button',{name:'Guide',exact:true}).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByLabel('Find guide topic').fill('saving');
  await expect(page.getByRole('navigation',{name:'Guide topics'}).getByRole('link')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button',{name:'Plugins',exact:true}).click();
  await expect(page.getByRole('dialog',{name:'Plugins'})).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button',{name:'Templates',exact:true}).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button',{name:'Steps',exact:true}).click();
  await expect(page.getByRole('complementary',{name:'Inspector',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Make',exact:true}).click();
  await expect(page.getByRole('heading',{name:/What do you want to make/})).toBeVisible();
  expect(errors).toEqual([]);
  await page.screenshot({path:testInfo.outputPath(`flows-audit-${theme}.png`)});
 });
}
