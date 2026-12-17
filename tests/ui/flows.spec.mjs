import {test, expect} from '@playwright/test';
test('picklist supports grouping, selection and Escape', async ({page}, testInfo) => {
 await page.goto('/tests/ui-fixtures/');
 const trigger=page.getByRole('combobox',{name:'Model'});
 await trigger.click();
 await expect(page.getByRole('option',{name:'Qwen local'})).toBeVisible();
 await page.screenshot({path: testInfo.outputPath('flows-picklist-check.png')}); // #175: TEMP is Windows-only, elsewhere it wrote to undefined/
 await expect(page.getByRole('option',{name:'Unavailable'})).toHaveAttribute('data-disabled','');
 await page.getByRole('option',{name:'Qwen local'}).click();
 await expect(page.getByTestId('value')).toHaveText('qwen');
 await trigger.focus(); await page.keyboard.press('ArrowDown');
 await expect(page.getByRole('listbox')).toBeVisible();
 await page.keyboard.press('Escape'); await expect(page.getByRole('listbox')).toHaveCount(0);
});
test('the Editor tab is Studio Cut, with no second editor to open', async ({page}) => {
 await page.goto('/tests/ui-fixtures/?studio');
 await expect(page.getByRole('heading',{name:'Editor',exact:true})).toBeVisible();
 await expect(page.getByText('Video editor',{exact:true})).toBeVisible();
 await expect(page.getByRole('button',{name:/Open video editor|Arrange clips/})).toHaveCount(0);
 await expect(page.getByText('Open the AnythingO Studio desktop app to use the editor.')).toBeVisible();
});
