import { chromium } from 'playwright';
const browser = await chromium.launch({channel:'chrome',headless:true});
const page = await browser.newPage({viewport:{width:1600,height:1000}});
for (const [name,url] of [['stageflow','https://stageflow.taruma.my.id/'],['shotdead','https://shotofthedead.com/studio']]) {
 try { await page.goto(url,{waitUntil:'domcontentloaded',timeout:25000}); await page.screenshot({path:`test-results/reference-${name}.png`}); console.log(name, (await page.locator('body').innerText()).slice(0,1800)); } catch(e) { console.log(name,e.message); }
}
await browser.close();
