import { expect, test } from '@playwright/test';

const host = (project: string) => 'http://127.0.0.1:' + (project === 'mobile' ? '3131' : '3129');

test('launches Solo from Classic, saves a guest loadout, and restores one private hint on reload', async ({ page }, info) => {
  await page.goto(host(info.project.name));
  await page.getByRole('link', { name: 'Play Enhanced' }).click();
  await page.getByRole('button', { name: 'Rare finds' }).click();
  await page.getByRole('button', { name: 'Save loadout' }).click();
  await expect(page.getByText('Loadout saved on this browser.')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: /Inspire 2 energy/, pressed: true })).toBeVisible();
  await page.getByRole('button', { name: 'Play Solo Enhanced' }).click();
  await expect(page).toHaveURL(/\/enhanced\/[0-9a-f-]{36}$/);
  await expect(page.getByText('Round 1 / 10')).toBeVisible();
  const inspire = page.getByRole('button', { name: 'Inspire', exact: true });
  await expect(inspire).toBeEnabled({ timeout: 12_000 });
  await inspire.click();
  const hint = page.getByText(/One valid answer starts with/);
  await expect(hint).toBeVisible();
  await expect(page.getByRole('meter')).toHaveAttribute('value', '1');
  const text = await hint.textContent();
  await page.reload();
  await expect(hint).toHaveText(text!);
  await expect(inspire).toBeDisabled();
});

test('creates a ten-round private Enhanced lobby and equips a room loadout', async ({ page }, info) => {
  await page.goto(host(info.project.name) + '/enhanced');
  await page.getByRole('link', { name: 'Open private Enhanced' }).click();
  await expect(page.getByRole('combobox', { name:'Mode', exact:true })).toHaveValue('enhanced');
  await expect(page.getByRole('combobox', { name:'Rounds', exact:true })).toHaveValue('10');
  await page.getByLabel('Display name', { exact:true }).fill('Honey Flight');
  await page.getByRole('button', { name: 'Create private room' }).click();
  await expect(page.getByText('PRIVATE ENHANCED LOBBY', { exact:true })).toBeVisible();
  await page.getByText('Room loadout', { exact:true }).click();
  await page.getByRole('button', { name: 'Rare finds' }).click();
  await page.getByRole('button', { name: 'Equip for this room' }).click();
  await expect(page.getByText('Room loadout saved.', { exact:false })).toBeVisible();
});

test('opens one shared Casual Enhanced match for two accepting players', async ({ browser, viewport, isMobile }, info) => {
  const context = { viewport, isMobile, hasTouch: isMobile };
  const [first, second] = await Promise.all([browser.newContext(context), browser.newContext(context)]);
  try {
    const [a, b] = await Promise.all([first.newPage(), second.newPage()]);
    await Promise.all([a,b].map(async (page, index) => {
      await page.goto(host(info.project.name) + '/matchmaking#casual-enhanced');
      await page.getByLabel('Enhanced display name').fill('Honey ' + (index === 0 ? 'One' : 'Two'));
      await page.getByRole('button', { name: 'Join Casual Enhanced' }).click();
      await page.getByRole('button', { name: 'Accept match' }).click();
    }));
    await Promise.all([a,b].map(page=>expect(page.getByRole('button', { name: 'Haste', exact:true })).toBeEnabled({ timeout:15_000 })));
    expect(a.url()).toBe(b.url());
    await expect(a.getByText('Round 1 / 10')).toBeVisible();
    await a.getByRole('button', { name: 'Haste', exact:true }).click();
    await expect(a.getByRole('meter')).toHaveAttribute('value','1');
    await expect(b.getByRole('meter')).toHaveAttribute('value','3');
  } finally {
    await Promise.all([first.close(), second.close()]);
  }
});
