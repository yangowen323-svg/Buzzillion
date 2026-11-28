import { expect, test } from '@playwright/test';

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
  await page.route('**/api/account/data*', async route => {
    const params = new URL(route.request().url()).searchParams;
    if (!params.has('part')) return route.fulfill({json:{state:'account',profile,preferences:{sound:false,reducedMotion:true}}});
    if (params.get('part') === 'history' && params.get('page') === '2') partTwo = true;
    return route.fulfill({json:{
      totals:{matches:2,best:510,lifetime_score:900,correct:11,incorrect:3,xp:190,streak:2,longest_streak:2,last_play_day:'2026-11-28'},
      categories:[{category:'Bees',correct:6,total:7}], achievements:[{key:'first-flight',earned_at:'2026-11-28T00:00:00Z'}],
      matches:[summary], guest:[], hasMore:params.get('part') === 'history' && params.get('page') === '1',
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
  await expect(page.getByText('1 of 15 earned')).toBeVisible();
  await page.getByRole('link', {name:'Account settings', exact:true}).click();
  await expect(page.getByRole('link', {name:'Export account data'})).toBeVisible();
  await expect(page.getByRole('button', {name:'Import this browser'})).toBeVisible();
});
