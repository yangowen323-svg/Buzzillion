import { expect, test } from '@playwright/test';

test('keeps the site out of search with a branded and public-safe share image', async ({ page, request, baseURL }) => {
  await page.goto('/');
  await expect(page).toHaveTitle('Buzzillion — Bee Swarm Trivia');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow');
  const source = await page.locator('meta[property="og:image"]').getAttribute('content');
  expect(source).toBeTruthy();
  const imagePath = new URL(source!, baseURL).pathname;
  expect(imagePath).toBe('/opengraph-image');
  const image = await request.get(imagePath);
  expect(image.ok()).toBeTruthy();
  expect(image.headers()['content-type']).toContain('image/png');
  const robots = await request.get('/robots.txt');
  expect(await robots.text()).toContain('Disallow: /');
  await page.goto('/leaderboards');
  await expect(page).toHaveTitle('Leaderboards | Buzzillion');
});
