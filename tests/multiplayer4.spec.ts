import { expect, test } from '@playwright/test';
import { releasedQuestions } from './support/released-questions';
const site = 'http://127.0.0.1:3129/multiplayer';

test('guest contexts join, ready, receive synchronized prompt and reconnect', async ({
  browser,
  context,
  page,
}) => {
  const second = await browser.newContext({ viewport: page.viewportSize() ?? undefined });
  const visitor = await browser.newContext({ viewport: page.viewportSize() ?? undefined });
  try {
    await page.goto(site);
    await expect(page.getByRole('heading', { name: 'Play with friends' })).toBeVisible();
    await page.getByRole('textbox', { name: 'Display name' }).fill('Amber Host');
    await page.getByRole('combobox', { name: 'Rounds', exact: true }).selectOption('5');
    await page.getByRole('combobox', { name: 'Seconds per round', exact: true }).selectOption('15');
    await page.getByRole('button', { name: 'Create private room' }).click();
    await expect(page.getByRole('heading', { name: /Room [A-Z2-9]{6}/ })).toBeVisible({ timeout: 12_000 });
    const code = (await page.getByRole('heading', { name: /Room [A-Z2-9]{6}/ }).textContent())!.split(' ')[1];
    expect((await context.cookies()).some((c) => c.name.startsWith('buzz-auth') && c.httpOnly)).toBe(true);
    const partner = await second.newPage();
    await partner.goto(site + '?room=' + code);
    await expect(partner.getByRole('textbox', { name: 'Room code' })).toHaveValue(code);
    await partner.getByRole('textbox', { name: 'Display name' }).fill('Pollen Guest');
    await partner.getByRole('button', { name: 'Join room' }).click();
    await expect(partner.getByRole('heading', { name: 'Room ' + code })).toBeVisible({ timeout: 12_000 });
    await partner.getByRole('button', { name: 'Mark ready' }).click();
    await page.getByRole('button', { name: 'Mark ready' }).click();
    await page.getByRole('button', { name: 'Start match' }).click({ timeout: 10_000 });
    await expect(page.getByRole('textbox', { name: 'Your answer' })).toBeVisible({ timeout: 12_000 });
    await expect(partner.getByRole('textbox', { name: 'Your answer' })).toBeVisible({ timeout: 10_000 });
    const prompt = await page.locator('.mp-layout h1').textContent();
    await expect(partner.locator('.mp-layout h1')).toHaveText(prompt!);
    const question = (await releasedQuestions).find((q) => q.prompt === prompt)!;
    await page.getByRole('textbox', { name: 'Your answer' }).fill(question.answers[0].label);
    await page.getByRole('button', { name: 'Submit answer' }).click();
    await expect(page.getByText('Answer locked in. Results appear when time is up.')).toBeVisible();
    await expect(partner.getByText('Submitted', { exact: true })).toBeVisible({ timeout: 9000 });
    await expect(partner.getByText(question.answers[0].label, { exact: true })).toHaveCount(0);
    await page.reload();
    await expect(page.getByText('Answer locked in. Results appear when time is up.')).toBeVisible({
      timeout: 7500,
    });
    const viewer = await visitor.newPage();
    await viewer.goto(site + '?room=' + code);
    await viewer.getByRole('textbox', { name: 'Display name' }).fill('Watching Bee');
    await viewer.getByRole('button', { name: 'Join room' }).click();
    await expect(viewer.getByText('Spectating', { exact: true })).toBeVisible();
    await expect(viewer.getByRole('textbox', { name: 'Your answer' })).toHaveCount(0);
    await expect(partner.getByRole('heading', { name: 'Round results' })).toBeVisible({ timeout: 20_000 });
    await expect(partner.getByText(question.answers[0].label, { exact: true })).toBeVisible();
  } finally {
    await second.close();
    await visitor.close();
  }
});
