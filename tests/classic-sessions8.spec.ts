import { randomInt } from 'node:crypto';
import { expect, test } from '@playwright/test';
import type { PublicGame } from '../lib/game/engine';

test('configured Classic binds its browser and saves the same verified result on retry', async ({ page, browser, viewport }, info) => {
  const base = 'http://127.0.0.1:' + (info.project.name === 'mobile' ? '3131' : '3129');
  const endpoint = base + '/api/classic';
  const visitor = await browser.newContext({ viewport });
  try {
    const suffix = randomInt(10_000_000, 99_999_999);
    const login = await page.request.post(base + '/api/account/auth', {
      headers: { Origin: base },
      data: { action: 'login', email: 'rank' + suffix + '@example.test', password: 'test-fixture-passphrase' },
    });
    expect(login.ok()).toBe(true);
    await page.goto(base);
    const start = page.waitForResponse(response => response.url() === endpoint
      && response.request().method() === 'POST' && response.request().postDataJSON()?.type === 'start');
    await page.getByRole('button', { name: 'Play Classic', exact: true }).click();
    const started = await start;
    expect(started.ok()).toBe(true);
    const active = await started.json() as PublicGame;
    expect(active).toMatchObject({ phase: 'question', revision: 0, rounds: [] });
    expect(active.question).not.toHaveProperty('answers');
    const cookie = (await page.context().cookies()).find(item => item.name === 'buzz-play');
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax', value: expect.stringMatching(/^[\da-f-]{36}\.[\da-f]{64}$/) });
    const other = await visitor.request.post(endpoint, {
      headers: { Origin: base }, data: { type: 'skip', id: active.id, revision: 0 },
    });
    expect(other.status()).toBe(404);

    for (let round = 1; round <= 7; round++) {
      await expect(page.getByText(`Round ${round} / 7`, { exact: true })).toBeVisible();
      await page.getByRole('button', { name: 'Skip question' }).click();
      if (round < 7) await page.getByRole('button', { name: 'Next question' }).click();
    }
    const finish = page.waitForResponse(response => response.url() === endpoint
      && response.request().method() === 'POST' && response.request().postDataJSON()?.type === 'next');
    await page.getByRole('button', { name: 'See results' }).click();
    const response = await finish;
    expect(response.ok()).toBe(true);
    const settled = await response.json();
    expect(settled).toMatchObject({ id: active.id, score: 0, phase: 'results', saveStatus: 'saved', unlockedAchievements: ['first-flight'] });
    await expect(page.getByText('Saved to your')).toBeVisible();

    const repeat = await page.request.post(endpoint, {
      headers: { Origin: base }, data: { type: 'next', id: active.id, revision: settled.revision - 1 },
    });
    expect(repeat.ok()).toBe(true);
    expect(await repeat.json()).toMatchObject({
      id: settled.id, revision: settled.revision, score: settled.score, saveStatus: settled.saveStatus,
      unlockedAchievements: settled.unlockedAchievements,
    });
  } finally {
    await visitor.close();
  }
});
