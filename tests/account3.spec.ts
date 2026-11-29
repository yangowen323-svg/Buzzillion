import { expect, test } from '@playwright/test';
import { achievementRewards } from '../lib/achievements/expansion';

test('guest can open the account menu and return from offline sign-in', async ({ page }) => {
  await page.goto('/');
  await page.locator('.account-menu summary').click();
  await expect(page.getByText('Accounts are offline', { exact: true })).toBeVisible();
  await page.getByRole('link', { name:'Sign in', exact:true }).click();
  await expect(page.getByRole('heading', { name:'Sign in' })).toBeVisible();
  await expect(page.getByText('Accounts are offline. Classic is available in guest mode.')).toBeVisible();
  await page.getByRole('link', { name:'Continue as guest' }).click();
  await expect(page.getByRole('button', { name:'Play Classic', exact:true })).toBeVisible();
});

test('mocked profile renders charts, paginated history, collection and settings', async ({ page }) => {
  const profile = { username:'amber_hive', avatar:'amber', visibility:'private', created_at:'2026-11-28T00:00:00Z' };
  const summary = { id:'matchA', mode:'classic', score:510, correct:6, incorrect:1, difficulty:'Expert',
    category_summary:{Bees:{correct:6,total:7}}, completed_at:'2026-11-28T00:00:00Z', duration_ms:52000, xp:90 };
  let partTwo = false;
  const legacyCareer = ['Daily Debut', 'Daily Regular', 'Daily Perfection', 'Rising Star', 'Season Veteran',
    'Collector', 'Showcase', 'Category Master', 'Weekly Regular'];
  const career = [
    ...legacyCareer.map((name, index) => ({ key: `career-${index}`, title: name })),
    ...achievementRewards.map(([key, title]) => ({ key, title })),
  ].map(entry => ({ ...entry, description: 'Complete verified play to unlock this achievement.', earnedAt: null, progress: 2, target: 3 }));
  await page.route('**/api/account/data*', async route => {
    const params = new URL(route.request().url()).searchParams;
    if (!params.has('part')) return route.fulfill({json:{state:'account',profile,preferences:{sound:false,reducedMotion:true}}});
    if (params.get('part') === 'history' && params.get('page') === '2') partTwo = true;
    return route.fulfill({json:{
      totals:{matches:2,eligible_matches:2,best:510,lifetime_score:900,correct:11,incorrect:3,xp:190,streak:2,longest_streak:2,last_play_day:'2026-11-28'},
      categories:[{category:'Bees',correct:6,total:7}], achievements:[{key:'first-flight',earned_at:'2026-11-28T00:00:00Z'}],
      matches:[summary], guest:[], hasMore:params.get('part') === 'history' && params.get('page') === '1',
      ...(params.get('part') === 'achievements' ? { extendedAchievements: { enhanced: {}, career } } : {}),
    }});
  });
  await page.goto('/profile');
  await expect(page.getByRole('heading', {name:'amber_hive'})).toBeVisible();
  await expect(page.getByRole('progressbar', {name:'XP to next level'})).toBeVisible();
  await expect(page.getByRole('meter', {name:'Bees: 6 of 7 correct, 86 percent'})).toBeVisible();
  await expect(page.locator('body')).toHaveJSProperty('scrollWidth', page.viewportSize()!.width);
  await page.getByRole('link', {name:'Match history', exact:true}).click();
  await page.getByRole('button', {name:'Next'}).click();
  await expect(page.getByText('Page 2')).toBeVisible();
  expect(partTwo).toBe(true);
  await page.getByRole('link', {name:'Achievements', exact:true}).click();
  await expect(page.getByRole('heading', {name:'First Flight'})).toBeVisible();
  await expect(page.getByText('1 of 50 earned')).toBeVisible();
  await expect(page.locator('.achievement-grid > li')).toHaveCount(50);
  await expect(page.getByRole('heading', { name:'First Enhanced Flight' })).toBeVisible();
  await expect(page.getByRole('heading', { name:'Rare Flight' })).toBeVisible();
  const mastery = page.getByRole('progressbar', {name:'Supreme Beekeeper progress'});
  await expect(mastery).toHaveAttribute('value','190');
  await expect(mastery).toHaveAttribute('max','21000');
  await page.getByRole('link', {name:'Account settings', exact:true}).click();
  await expect(page.getByRole('link', {name:'Export account data'})).toBeVisible();
  await expect(page.getByRole('button', {name:'Import this browser'})).toBeVisible();
});

test('renders a verified unlock on the results screen', async ({ page }) => {
  await page.route('**/api/classic', async route => {
    const response = await route.fetch();
    const game = await response.json();
    if (game.phase !== 'results') return route.fulfill({ response });
    return route.fulfill({ response, json:{...game,saveStatus:'saved',unlockedAchievements:['first-flight']} });
  });
  await page.goto('/');
  await page.getByRole('button', { name:'Play Classic', exact:true }).click();
  for (let round = 1; round <= 7; round++) {
    await expect(page.getByText(`Round ${round} / 7`, { exact: true })).toBeVisible();
    await page.getByRole('button', { name:'Skip question' }).click();
    await page.getByRole('button', { name:round === 7 ? 'See results' : 'Next question' }).click();
  }
  await expect(page.getByText('Achievement unlocked', { exact:true })).toBeVisible();
  await expect(page.getByText('First Flight', { exact:true })).toBeVisible();
});
