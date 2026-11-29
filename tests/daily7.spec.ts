import { randomInt, randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import type { DailyAttempt, DailyOverview } from '../lib/daily/contracts';

const host = (project: string) => 'http://127.0.0.1:' + (project === 'mobile' ? '3131' : '3129');

test('offline Daily explains setup and keeps Classic reachable', async ({ page }) => {
  await page.goto('/daily');
  await expect(page.getByRole('heading', { name: 'Daily Challenge', exact: true })).toBeVisible();
  await expect(page.getByText('Daily Challenge is offline', { exact: true })).toBeVisible();
  await expect(page.getByRole('main').getByRole('link', { name: 'Play Classic' })).toHaveAttribute('href', '/');
  await expect(page.getByRole('button', { name: 'Start official challenge' })).toHaveCount(0);
});

test('guest practice resumes after reload, preserves the round, and creates no official score', async ({ page, context }, info) => {
  const base = host(info.project.name);
  await page.goto(base + '/daily');
  await expect(page.getByRole('link', { name: 'Sign in for official play' })).toHaveAttribute('href', '/login');
  await page.getByRole('button', { name: 'Play practice' }).click();
  await expect(page.getByText('Practice · Round 1 of 7')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Your answer' })).toBeVisible();
  const prompt = await page.locator('#daily-round').textContent();
  expect((await context.cookies()).find(cookie => cookie.name === 'buzz-daily')).toMatchObject({ httpOnly: true, sameSite: 'Lax' });

  await page.reload();
  await expect(page.locator('#daily-round')).toHaveText(prompt!);
  const status = await (await page.request.get(base + '/api/daily')).json() as DailyOverview;
  expect(status).toMatchObject({ official: null, rank: null, streak: 0, practice: { phase: 'question' } });

  for (let round = 1; round <= 7; round++) {
    await page.getByRole('button', { name: 'Skip round' }).click();
    if (round < 7) await page.getByRole('button', { name: 'Next round' }).click();
  }
  await expect(page.getByRole('heading', { name: 'Practice complete' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy share text' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Play practice' }).click();
  await expect(page.getByText('Practice · Round 1 of 7')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Your streak' })).toHaveCount(0);
});

test('verified players see the same first prompt, reconnect once, and share a spoiler-free private result', async ({
  browser, page, context, viewport, isMobile,
}, info) => {
  const base = host(info.project.name);
  const second = await browser.newContext({ viewport, isMobile, hasTouch: isMobile });
  try {
    await context.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: async () => { throw new Error('Clipboard unavailable'); } },
      });
    });
    const other = await second.newPage();
    const uid = randomInt(1000000, 10000000);
    await Promise.all([page, other].map(async (player, i) => {
      const login = await player.request.post(base + '/api/account/auth', {
        headers: { Origin: base },
        data: { action: 'login', email: 'rank' + (uid + i) + '@example.test', password: 'test-fixture-passphrase' },
      });
      expect(login.ok()).toBe(true);
      await player.goto(base + '/daily');
      await player.getByRole('button', { name: 'Start official challenge' }).click();
      await expect(player.getByRole('textbox', { name: 'Your answer' })).toBeVisible();
    }));
    const firstPrompt = await page.locator('#daily-round').textContent();
    await expect(other.locator('#daily-round')).toHaveText(firstPrompt!);
    const overview = await (await page.request.get(base + '/api/daily')).json() as DailyOverview;
    const retried = await page.request.post(base + '/api/daily', {
      headers: { Origin: base },
      data: { action: 'official', day: overview.day, requestId: randomUUID() },
    });
    expect(retried.ok()).toBe(true);
    const replay = (await retried.json() as { attempt: DailyAttempt }).attempt;
    expect(replay).toMatchObject({ id: overview.official!.id, deadline: overview.official!.deadline });
    expect(JSON.stringify(replay)).not.toMatch(/"answers"|"lookup"|"deck"/i);
    await page.reload();
    await expect(page.locator('#daily-round')).toHaveText(firstPrompt!);

    for (let round = 1; round <= 7; round++) {
      await page.getByRole('button', { name: 'Skip round' }).click();
      if (round < 7) await page.getByRole('button', { name: 'Next round' }).click();
    }
    await expect(page.getByRole('heading', { name: 'Daily Challenge complete' })).toBeVisible();
    await expect(page.getByText('Your rank among public scores is')).toContainText('#1');
    await expect(page.getByText('1 day', { exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'rank' + uid })).toHaveCount(0);
    await page.getByRole('button', { name: 'Copy share text' }).click();
    const share = page.getByRole('textbox', { name: 'Copy this spoiler-free score' });
    await expect(share).toHaveValue(new RegExp('Daily Challenge.*UTC\\n0 pts · 0/7 correct\\n.*\\/daily'));
    expect(await share.inputValue()).not.toContain(firstPrompt);
  } finally {
    await second.close();
  }
});
