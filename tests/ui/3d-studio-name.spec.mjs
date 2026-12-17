import {test,expect} from '@playwright/test';
test('3D Studio name is consistent in toolbar, workspace and guide',async({page})=>{
 await page.goto('/');
 await page.getByRole('button',{name:'3D Studio',exact:true}).click();
 await expect(page.getByText('3D Studio',{exact:true}).first()).toBeVisible();
 await expect(page.getByRole('button',{name:'Help and guide'})).toBeVisible(); // the intro line was replaced by this button
 await page.keyboard.press('Escape');
 await page.getByRole('button',{name:'Guide',exact:true}).click();
 await page.getByLabel('Find guide topic').fill('3D Studio');
 await expect(page.getByRole('navigation',{name:'Guide topics'}).getByRole('link',{name:'3D Studio'})).toBeVisible();
});
