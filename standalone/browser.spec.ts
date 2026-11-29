import { expect, test } from '@playwright/test';
import type { Question } from '../lib/game/schema';

test('loads all 500 cards, completes Classic, and retains local results', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', request => requests.push(request.url()));
  await page.goto('./');
  const base = page.url();
  await expect(page.getByText('Unverified scores.')).toBeVisible();
  const response = page.waitForResponse(value => value.url() === new URL('questions.json', base).href);
  await page.getByRole('button', { name: 'Play Classic' }).click();
  const bank: Question[] = await (await response).json();
  expect(new Set(bank.map(card => card.id)).size).toBe(500);

  for (let round = 1; round <= 7; round++) {
    await expect(page.getByText('Classic · Round ' + round + ' / 7')).toBeVisible();
    const prompt = await page.getByRole('heading', { level: 1 }).textContent();
    const answer = bank.find(card => card.prompt === prompt)!.answers[0];
    await page.getByLabel('Your answer').fill(answer.aliases[0] ?? answer.label);
    await page.getByLabel('Your answer').press('Enter');
    await expect(page.getByRole('heading', { name: 'Correct', exact: true })).toBeVisible();
    await page.getByRole('button', { name: round === 7 ? 'See results' : 'Next question' }).click();
  }
  await expect(page.getByText('7 / 7 correct · Classic · Unverified')).toBeVisible();
  await page.reload();
  await page.getByText('Recent matches').click();
  await expect(page.getByText(/Classic · \d+ points · 7 correct/)).toBeVisible();
  await page.getByRole('link', { name: 'Sources and credits' }).click();
  await expect(page.getByRole('heading', { name: 'Sources and credits' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'CC BY-SA 3.0' })).toBeVisible();
  expect(requests.every(url => new URL(url).origin === new URL(base).origin)).toBe(true);
});

test('plays ten Enhanced rounds with ability activation and final conversion', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: 'Play Enhanced' }).click();
  await page.getByRole('button', { name: /Honey Shield/ }).click();
  await page.getByRole('button', { name: /Conversion/ }).click();
  const response = page.waitForResponse(value => value.url().endsWith('/questions.json'));
  await page.getByRole('button', { name: 'Start Enhanced' }).click();
  const bank: Question[] = await (await response).json();
  await page.getByRole('button', { name: 'Haste · 2' }).click();
  await expect(page.getByText('Haste activated.')).toBeVisible();
  for (let round = 1; round <= 10; round++) {
    await expect(page.getByText('Enhanced · Round ' + round + ' / 10')).toBeVisible();
    const prompt = await page.getByRole('heading', { level: 1 }).textContent();
    await page.getByLabel('Your answer').fill(bank.find(card => card.prompt === prompt)!.answers[0].label);
    await page.getByRole('button', { name: 'Submit' }).click();
    await expect(page.getByRole('heading', { name: 'Correct', exact: true })).toBeVisible();
    if (round === 10) {
      await page.getByRole('button', { name: 'Use Conversion' }).click();
      await expect(page.getByText(/Conversion \+\d+ pts/)).toBeVisible();
    }
    await page.getByRole('button', { name: round === 10 ? 'See results' : 'Next question' }).click();
  }
  await expect(page.getByText('10 / 10 correct · Enhanced · Unverified')).toBeVisible();
  await page.getByRole('button', { name: 'Back to lobby' }).click();
  await expect(page.getByRole('button', { name: 'Play Enhanced' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
});
