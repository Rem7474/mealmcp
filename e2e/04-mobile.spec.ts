import { expect, type Page, test } from '@playwright/test';
import { signIn } from './helpers';

async function expectNoHorizontalOverflow(page: Page, context: string) {
  const result = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const sw = document.documentElement.scrollWidth;
    const offenders: string[] = [];
    if (sw > vw) {
      for (const el of document.querySelectorAll('*')) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.right > vw + 1) {
          offenders.push(`${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)} (right=${Math.round(r.right)} > ${vw})`);
          if (offenders.length >= 8) break;
        }
      }
    }
    return { vw, sw, offenders };
  });
  expect(
    result.sw,
    `${context}: scrollWidth ${result.sw} > clientWidth ${result.vw}; offenders: ${result.offenders.join(', ')}`,
  ).toBeLessThanOrEqual(result.vw);
}

test('shopping and stock fit mobile viewport without horizontal overflow (FR & narrow screens)', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await signIn(page);

  // Switch to French where labels ("J'ai fait les courses", "Non alimentaire", "Utiliser du stock") are longer.
  await page.addInitScript(() => localStorage.setItem('mealmcp.lang', 'fr'));
  await page.goto('/#shopping');
  await page.reload();
  await expect(page.getByRole('button', { name: 'Générer' })).toBeVisible();
  await expectNoHorizontalOverflow(page, 'shopping initial (fr 360px)');

  // Open the Generate modal on mobile to verify date inputs do not overflow.
  await page.getByRole('button', { name: 'Générer' }).click();
  await expect(page.getByRole('dialog', { name: 'Générer depuis le planning' })).toBeVisible();
  await expectNoHorizontalOverflow(page, 'shopping generate sheet (fr 360px)');
  await page.getByRole('button', { name: 'Fermer' }).click();

  // Add a long-named item and verify the list starts high enough to fit several rows without scrolling.
  await page.getByRole('textbox', { name: 'Article' }).fill('Crème liquide entière bio UHT 30% MG');
  await page.getByRole('textbox', { name: 'Quantité' }).fill('400');
  await page.getByRole('combobox', { name: 'Unité' }).fill('ml');
  await page.getByRole('button', { name: 'Ajouter', exact: true }).click();
  const addedItem = page.getByText('Crème liquide entière bio UHT 30% MG');
  await expect(addedItem).toBeVisible();
  const firstRowBox = await page.locator('ul li').first().boundingBox();
  expect(firstRowBox?.y ?? 999, 'Shopping list should start well above the fold on mobile').toBeLessThan(280);
  await expectNoHorizontalOverflow(page, 'shopping with item (fr 360px)');

  await page.getByRole('checkbox', { name: 'Crème liquide entière bio UHT 30% MG' }).click();
  await expect(page.getByRole('button', { name: 'Mettre en stock' })).toBeVisible();
  await expectNoHorizontalOverflow(page, 'shopping with checked basket (fr 360px)');

  // Add a non-food item so the filter chips appear, and verify grouping and filter bars do not overlap.
  await page.getByRole('textbox', { name: 'Article' }).fill('Liquide vaisselle');
  await page.getByRole('checkbox', { name: 'Non alimentaire' }).click();
  await page.getByRole('button', { name: 'Ajouter', exact: true }).click();
  await expect(page.getByText('Liquide vaisselle')).toBeVisible();
  const groupBox = await page.getByRole('group', { name: 'Regrouper par' }).boundingBox();
  const filterBox = await page.getByRole('group', { name: 'Filtrer' }).boundingBox();
  expect(groupBox && filterBox, 'Both grouping and filter groups should be visible').toBeTruthy();
  expect(filterBox!.y, 'Filter bar should sit cleanly below the grouping bar on mobile without overlapping').toBeGreaterThanOrEqual(
    groupBox!.y + groupBox!.height - 1,
  );
  await expectNoHorizontalOverflow(page, 'shopping with non-food filter (fr 360px)');

  // Open the barcode scan sheet from the mobile FAB and verify it stays anchored near the bottom of the viewport.
  const scanFab = page.getByRole('button', { name: 'Scanner un article' });
  const scanBox = await scanFab.boundingBox();
  expect(scanBox?.y ?? 0, 'Scan FAB should sit at the bottom of the viewport, not over the header/toolbar').toBeGreaterThan(500);
  await scanFab.click();
  await expect(page.getByRole('dialog', { name: 'Scanner un article' })).toBeVisible();
  await expectNoHorizontalOverflow(page, 'shopping scan sheet (fr 360px)');
  await page.getByRole('button', { name: 'Fermer' }).click();

  // Check ultra-narrow 320px width too.
  await page.setViewportSize({ width: 320, height: 667 });
  await expectNoHorizontalOverflow(page, 'shopping (fr 320px)');

  // 2. Stock page: check mobile layout and location filter tabs at 360px and 320px.
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto('/#stock');
  await expect(page.getByRole('heading', { name: /Frigo/ })).toBeVisible();
  await expectNoHorizontalOverflow(page, 'stock initial (fr 360px)');

  const tablist = page.getByRole('tablist', { name: 'Emplacement' });
  if (await tablist.isVisible()) {
    await tablist.getByRole('tab', { name: /Frigo/ }).click();
    await expectNoHorizontalOverflow(page, 'stock filtered to fridge (fr 360px)');
  }

  await page.setViewportSize({ width: 320, height: 667 });
  await expectNoHorizontalOverflow(page, 'stock (fr 320px)');
});
