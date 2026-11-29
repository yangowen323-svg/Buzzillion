import { expect, test, type Page } from '@playwright/test';
import { firstBloomCatalog } from '../lib/cosmetics/catalog';
import type { Season, SeasonResponse } from '../lib/season/contracts';

const host = (project: string) => 'http://127.0.0.1:' + (project === 'mobile' ? '3131' : '3129');
const login = (page: Page, base: string, player: string) => page.request.post(base + '/api/account/auth', {
  headers: { Origin: base }, data: { action: 'login', email: player + '@example.test', password: 'test-fixture-passphrase' },
});

test('shows the unscheduled First Bloom and 50 reward previews when offline', async ({ page }) => {
  await page.goto('/season');
  await expect(page.getByRole('heading', { name: 'The First Bloom', exact: true })).toBeVisible();
  await expect(page.getByText('Unscheduled', { exact: true })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Season reward levels' }).getByRole('listitem')).toHaveCount(50);
  await expect(page.getByText('Bloom Sovereign', { exact: true }).last()).toBeVisible();
  await expect(page.locator('body')).toHaveJSProperty('scrollWidth', page.viewportSize()!.width);
  await page.getByRole('link', { name: 'Archive', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Season archive' })).toBeVisible();
  await expect(page.getByText('The archive is temporarily unavailable.')).toBeVisible();
});

test('shows scheduled mission eligibility, account XP, earned rewards, and archived standings', async ({ page }) => {
  const now = '2026-12-12T12:00:00.000Z';
  const current: Season = {
    id: '2e13a8f3-71ac-41e3-8ef7-eb3fece897cc', name: 'The First Bloom', status: 'active', startsAt: '2026-12-01T00:00:00Z',
    endsAt: '2027-01-01T00:00:00Z', durationDays: 31, maxLevel: 50, resetPercent: 0, xp: 154, level: 1, ranked: null,
    rewards: firstBloomCatalog.map((item, index) => ({ level: index + 1, cosmetic: item.id, earned: index === 0, earnedAt: index === 0 ? now : null })),
    xpLeaderboard: [{ rank: 1, username: 'pollenstar', value: 303 }], rankedLeaderboard: [],
  };
  const previous: Season = {
    ...current, id: '66c2926e-8b27-4e58-ad11-7cb93ae159e7', name: 'Harvest', status: 'completed', startsAt: '2026-11-01T00:00:00Z',
    endsAt: '2026-12-01T00:00:00Z', xp: 200, level: 2, ranked: { rating: 1143, matches: 10, wins: 3 },
    rewards: current.rewards.map(reward => ({ ...reward, earnedAt: reward.earned ? '2026-11-15T00:00:00Z' : null })),
    rankedLeaderboard: [{ rank: 1, username: 'amberace', value: 1240 }],
  };
  const data: SeasonResponse = {
    state: 'account', reducedMotion: true, overview: { current, upcoming: null, archive: [previous], serverNow: now },
    missions: {
      daily: [{ key: 'daily-win', title: 'Daily flight', description: 'Complete the Daily Challenge.', duration: 'daily',
        kind: 'daily', target: 1, xp: 20, startsAt: '2026-12-12T00:00:00Z', endsAt: '2026-12-13T00:00:00Z',
        progress: 1, completedAt: now, modes: ['daily'] }],
      weekly: [], achievements: [{ key: 'daily-debut', title: 'Daily Debut', description: 'Complete an official challenge.', earnedAt: now, progress: 1, target: 1 }],
    },
  };
  await page.route('**/api/season**', route => {
    const page = new URL(route.request().url()).searchParams.get('archivePage');
    if (!page) return route.fulfill({ json: data });
    const archive = page === '1' ? [previous] : [{ ...previous, name: 'Meadow Summer' }];
    return route.fulfill({ json: { state: 'account', archive, page: Number(page), hasMore: page === '1' } });
  });
  await page.goto('/season');
  await expect(page.getByText(/Closes in 19d/)).toBeVisible();
  await expect(page.getByRole('progressbar', { name: 'Progress to the next season level' })).toHaveAttribute('value', '54');
  await expect(page.getByText('46 XP to level 2')).toBeVisible();
  const mission = page.getByRole('region', { name: 'Daily missions' });
  await expect(mission.getByText('Completed', { exact: true })).toBeVisible();
  await expect(mission.getByText('Eligible: Daily Challenge', { exact: true })).toBeVisible();
  await expect(mission.getByText('Rotation ends in 12h 0m')).toBeVisible();
  await expect(page.getByRole('progressbar', { name: 'Daily Debut progress' })).toHaveAttribute('value', '1');
  await page.reload();
  await expect(page.getByRole('complementary', { name: 'Recently unlocked' }).getByText('Clover Scout')).toBeVisible();
  await page.getByRole('link', { name: 'Archive', exact: true }).click();
  await expect(page.getByText('Your finish:')).toContainText('Level 2 / 50');
  await expect(page.getByText('Your ranked snapshot:')).toContainText('1143 rating');
  await expect(page.getByRole('table', { name: 'Ranked' }).getByText('amberace')).toBeVisible();
  await page.getByRole('link', { name: 'Older seasons', exact: true }).click();
  await expect(page).toHaveURL(/\/season\/archive\?page=2$/);
  await expect(page.getByText('Meadow Summer', { exact: true })).toBeVisible();
  await expect(page.getByText('Harvest', { exact: true })).toHaveCount(0);
  await page.getByRole('link', { name: 'Newer seasons', exact: true }).click();
  await expect(page.getByText('Harvest', { exact: true })).toBeVisible();
});

test('restricts season administration and audits settings saved by an administrator', async ({ page }, info) => {
  const base = host(info.project.name);
  const adminPage = base + '/admin/season';
  const adminApi = base + '/api/admin/season';
  expect((await page.goto(adminPage))?.status()).toBe(404);
  expect((await page.request.get(adminApi)).status()).toBe(401);
  expect((await login(page, base, 'rank80808079')).ok()).toBe(true);
  expect((await page.goto(adminPage))?.status()).toBe(404);
  expect((await page.request.get(adminApi)).status()).toBe(403);
  expect((await page.request.post(adminApi, { headers: { Origin: base }, data: { action: 'validateDaily' } })).status()).toBe(403);
  expect((await login(page, base, 'rank80808080')).ok()).toBe(true);
  expect((await page.request.post(adminApi, { headers: { Origin: 'https://other.example.test' }, data: { action: 'validateDaily' } })).status()).toBe(403);
  expect((await page.reload())?.status()).toBe(200);
  await expect(page.getByRole('heading', { name: 'Season administration', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Reward transactions' }).getByText('Cosmetic', { exact: true }).first()).toBeVisible();
  await page.getByText('Create an unscheduled season', { exact: true }).click();
  await page.getByRole('textbox', { name: 'Season name', exact: true }).fill('Garden Flight');
  await page.getByRole('button', { name: 'Create season', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Unscheduled season created.' })).toBeVisible();
  const seasonSelector = page.getByRole('combobox', { name: 'Season', exact: true });
  await expect(seasonSelector.locator('option:checked')).toHaveText('Garden Flight · unscheduled');
  await page.getByText('Schedule season', { exact: true }).click();
  await page.getByLabel('Starts at (UTC)', { exact: true }).fill(new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 16));
  await page.getByRole('button', { name: 'Save schedule', exact: true }).click();
  await expect(seasonSelector.locator('option:checked')).toHaveText('Garden Flight · upcoming');
  await page.getByText('Edit reward track', { exact: true }).click();
  await page.getByRole('combobox', { name: 'Cosmetic reward', exact: true }).selectOption('first-bloom-avatar');
  await page.getByRole('button', { name: 'Save reward', exact: true }).click();
  await expect(page.getByText('1 reward slots assigned across 50 levels.')).toBeVisible();
  await page.getByText('Preview seasonal progression', { exact: true }).click();
  await page.getByLabel('Simulated seasonal XP').fill('250');
  await page.getByRole('button', { name: 'Preview level', exact: true }).click();
  await expect(page.getByText('250 XP reaches level 2.')).toBeVisible();
  await page.getByRole('button', { name: 'Validate today’s challenge', exact: true }).click();
  await expect(page.getByText('Daily generation valid', { exact: true })).toBeVisible();
  const mission = page.getByRole('region', { name: 'Missions', exact: true });
  await mission.getByRole('textbox', { name: 'Mission key', exact: true }).fill('garden-flight');
  await mission.getByRole('textbox', { name: 'Title', exact: true }).fill('Garden practice');
  await mission.getByRole('textbox', { name: 'Description', exact: true }).fill('Finish a verified Classic match.');
  await mission.getByRole('button', { name: 'Save mission', exact: true }).click();
  await expect(mission.locator('option', { hasText: 'Garden practice (daily)' })).toHaveCount(1);

  const cosmetics = page.getByRole('region', { name: 'Cosmetics', exact: true });
  await cosmetics.getByRole('combobox', { name: 'Catalog item' }).selectOption('royal-keeper-rank');
  await cosmetics.getByRole('button', { name: 'Disable cosmetic' }).click();
  await expect(cosmetics.getByRole('button', { name: 'Enable cosmetic' })).toBeEnabled();
  await cosmetics.getByRole('button', { name: 'Enable cosmetic' }).click();
  await expect(cosmetics.getByRole('button', { name: 'Disable cosmetic' })).toBeEnabled();

  const audit = page.getByRole('region', { name: 'Audit log' });
  await expect(audit.getByText('season.create', { exact: true })).toBeVisible();
  await expect(audit.getByText('season.schedule', { exact: true })).toBeVisible();
  await expect(audit.getByText('season.reward', { exact: true })).toBeVisible();
  await expect(audit.getByText('mission.save · garden-flight', { exact: true })).toBeVisible();
  await expect(audit.getByText('cosmetics.set_enabled', { exact: true })).toHaveCount(2);
});
