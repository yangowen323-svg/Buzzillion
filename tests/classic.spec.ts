import { expect, test } from '@playwright/test';
import { releasedQuestions } from './support/released-questions';

test('lobby, settings, full match and local progression', async ({ page }, info) => {
  const browserErrors: string[] = [];
  page.on('pageerror', error => browserErrors.push(error.message));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'How well do you know the hive?' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Play Daily Challenge' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Player progression' }).getByRole('link', { name: /Season and missions/ })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Play Enhanced' })).toBeVisible();
  await expect(page.locator('body')).toHaveJSProperty('scrollWidth', info.project.name === 'mobile' ? 412 : 1440);
  if (process.env.BUZZILLION_CAPTURE) {
    await page.screenshot({ path: `/tmp/buzzillion-${info.project.name}.png`, fullPage: true, animations: 'disabled' });
  }

  await page.getByRole('navigation').getByRole('button', { name: 'How to play' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('switch', { name: /Sound effects/ }).check();
  await page.getByRole('switch', { name: /Reduced motion/ }).check();
  await page.getByRole('button', { name: 'Done' }).click();
  await page.reload();
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByRole('switch', { name: /Sound effects/ })).toBeChecked();
  await expect(page.getByRole('switch', { name: /Reduced motion/ })).toBeChecked();
  await page.getByRole('button', { name: 'Done' }).click();

  await page.getByRole('button', { name: 'Filters' }).click();
  await page.getByLabel('Category').selectOption('Bees');
  await page.getByLabel('Difficulty').selectOption('Advanced');
  await page.getByRole('button', { name: 'Done' }).click();

  const start = page.waitForResponse(response => response.url().endsWith('/api/classic') && response.ok());
  await page.getByRole('button', { name: 'Play Classic' }).click();
  const payload = await (await start).json();
  expect(payload.question).not.toHaveProperty('answers');
  expect(payload.rounds).toEqual([]);
  expect(payload.question).toMatchObject({ category: 'Bees', difficulty: 'Advanced' });
  expect(payload.question).not.toHaveProperty('provenance');
  const first = (await releasedQuestions).find(question => question.id === payload.question.id);
  expect(first).toBeDefined();

  await page.getByRole('button', { name: 'Leave match' }).click();
  await page.getByRole('button', { name: 'Keep playing' }).click();
  const answer = page.getByRole('textbox', { name: 'Your answer' });
  await answer.fill('not an answer');
  await answer.press('Enter');
  await expect(page.getByText('That answer isn’t on the list. Try another guess.')).toBeVisible();
  const accepted = first!.answers[0];
  await answer.fill((accepted.aliases[0] ?? accepted.label).toUpperCase());
  await page.getByRole('button', { name: 'Submit' }).click();
  await expect(page.getByRole('heading', { name: 'Correct!' })).toBeVisible();
  await expect(page.getByText('Rarity points', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Next question' }).click();

  const prompts = new Set([payload.question.prompt]);
  for (let round = 1; round < 7; round++) {
    await expect(page.getByText(`Round ${round + 1} / 7`, { exact: true })).toBeVisible();
    await expect(page.locator('.question-tags')).toHaveText('BeesAdvanced');
    prompts.add(await page.locator('.question-panel h1').innerText());
    await page.getByRole('button', { name: 'Skip question' }).click();
    await page.getByRole('button', { name: round === 6 ? 'See results' : 'Next question' }).click();
  }

  expect(prompts.size).toBe(7);
  await expect(page.getByRole('heading', { name: 'Classic complete' })).toBeVisible();
  await expect(page.getByText('1 of 7 answered correctly')).toBeVisible();
  await expect(page.locator('.result-round')).toHaveCount(7);
  await page.locator('.result-round summary').first().click();
  await expect(page.getByRole('link', { name: 'Question source' })).toBeVisible();
  await page.getByRole('button', { name: 'My stats' }).click();
  await expect(page.getByRole('heading', { name: 'My stats' })).toBeVisible();
  await expect(page.getByText('1/7 correct')).toBeVisible();
  await expect(page.locator('.stat').nth(0)).toContainText(String(101 - accepted.weight));
  await expect(page.locator('.stat').nth(1)).toContainText(String(101 - accepted.weight));
  await page.reload();
  await page.getByRole('button', { name: 'My stats' }).click();
  await expect(page.getByText('1/7 correct')).toBeVisible();
  expect(browserErrors).toEqual([]);
});

test('server clock expires and reveals after 25 seconds', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'Both layouts use the same server clock.');
  await page.goto('/');
  await page.getByRole('button', { name: 'Play Classic' }).click();
  await expect(page.getByRole('timer')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Time’s up' })).toBeVisible({ timeout: 29_000 });
  await expect(page.getByText('+0 pts')).toBeVisible();
  await page.getByRole('button', { name: 'Next question' }).click();
  await expect(page.getByRole('timer')).toBeVisible();
  await expect(page.getByText('Round 2 / 7', { exact: true })).toBeVisible();
});
