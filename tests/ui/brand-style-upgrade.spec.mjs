import { expect, test } from '@playwright/test';

test.use({ channel: 'chrome' });

const SAMPLE_CSS = `:root {
  --bg-canvas: #F4F4F4;
  --card-surface: #FFFFFF;
  --ink-primary: #111111;
  --accent-cta: #F23533;
}
body { font-family: "Inter", sans-serif; border-radius: 10px; }`;

for (const theme of ['dark', 'light']) {
  test(`Brand Kit 7-layer forensic style.json & CSS capture work cleanly in ${theme} theme (1920px & 360px)`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
    });

    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.addInitScript((chosenTheme) => {
      localStorage.setItem('flows-setup', JSON.stringify({ choice: 'pc', at: '2026-11-30' }));
      localStorage.setItem('flows-welcome-seen', '1');
      localStorage.setItem('flows-theme', chosenTheme);
      const saved = [];
      window.desktop = {
        ...(window.desktop || {}),
        brandList: async () => ({ brands: [...saved], activeId: '' }),
        brandCreate: async (b) => {
          const item = { ...b, id: `brand-${saved.length + 1}` };
          saved.push(item);
          return { brand: item, brands: [...saved], activeId: '' };
        },
        brandUpdate: async (id, b) => {
          const idx = saved.findIndex((x) => x.id === id);
          if (idx >= 0) saved[idx] = { ...saved[idx], ...b, id };
          return { brand: saved[idx], brands: [...saved], activeId: '' };
        },
        brandRemove: async (id) => {
          const idx = saved.findIndex((x) => x.id === id);
          if (idx >= 0) saved.splice(idx, 1);
          return { removedId: id, brands: [...saved], activeId: '' };
        },
        brandSetActive: async (id) => ({ activeId: id, brands: [...saved] }),
      };
    }, theme);

    await page.goto('/');
    await page.waitForLoadState('domcontentloaded');

    // Open Brand Kits from Settings
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: /Brand Kits/i }).click();

    const dialog = page.getByRole('dialog', { name: 'Brand kits' });
    await expect(dialog).toBeVisible({ timeout: 10000 });

    // Exercise Brand-Capture CSS/HTML token extractor
    await dialog.getByRole('button', { name: 'Capture from CSS/HTML' }).click();
    const cssBox = dialog.getByRole('textbox', { name: 'Paste CSS or HTML brand tokens' });
    await cssBox.fill(SAMPLE_CSS);
    await dialog.getByRole('button', { name: 'Extract brand tokens' }).click();

    await expect(dialog.getByText(/Valid 7-layer style\.json/i)).toBeVisible();
    await expect(dialog.getByText(/Locked · 4 colours/i)).toBeVisible();

    // Verify zero horizontal overflow at 1920px desktop
    const desktopOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(desktopOverflow).toBeLessThanOrEqual(2);

    // Verify 360px mobile viewport renders without uncaught errors or broken dialog bounds
    await page.setViewportSize({ width: 360, height: 800 });
    await expect(dialog).toBeVisible();

    expect(errors).toEqual([]);
  });
}
