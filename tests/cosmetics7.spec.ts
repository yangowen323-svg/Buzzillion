import { expect, test } from '@playwright/test';

test('lets offline visitors preview the catalog and filter by collection and slot', async ({ page }) => {
  await page.goto('/cosmetics');
  await expect(page.getByRole('heading', { name: 'Cosmetic collection' })).toBeVisible();
  await expect(page.getByText('75 cosmetics', { exact: true })).toBeVisible();
  await expect(page.getByText(/You can still preview/)).toBeVisible();
  await page.getByRole('combobox', { name: 'Collection' }).selectOption('diamond-hive');
  await page.getByRole('combobox', { name: 'Slot' }).selectOption('theme');
  await expect(page.getByRole('button', { name: /^Preview / })).toHaveCount(1);
  await page.getByRole('button', { name: /^Preview Glacial Vault/ }).click();
  await expect(page.getByRole('heading', { name: 'Glacial Vault' })).toBeVisible();
  await expect(page.locator('body')).toHaveJSProperty('scrollWidth', page.viewportSize()!.width);
});

test('equips a profile reward and preserves it through reload until unequipped', async ({ page }, info) => {
  const app = 'http://127.0.0.1:' + (info.project.name === 'mobile' ? '3131' : '3129');
  const login = await page.request.post(app + '/api/account/auth', {
    headers: { Origin: app },
    data: { action: 'login', email: 'rank779@example.test', password: 'test-fixture-passphrase' },
  });
  expect(login.ok()).toBe(true);
  await page.goto(app + '/cosmetics');
  await expect(page.getByText('1 of 75 owned', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Equip avatar', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Clover Scout equipped.' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Unequip', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Your loadout' })
    .getByRole('button', { name: 'Clover Scout', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Unequip', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Clover Scout removed' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Equip avatar', exact: true })).toBeVisible();
});
