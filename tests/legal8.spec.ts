import { expect, test } from '@playwright/test';

test('policy links are reachable from Classic without a player account', async ({ page }) => {
  await page.goto('/');
  const policies = page.getByRole('navigation', { name: 'Policies and attribution' });
  const pages = [
    { link: 'Privacy', path: '/privacy', heading: 'Privacy policy', section: 'Retention, export, and deletion' },
    { link: 'Terms', path: '/terms', heading: 'Terms of use', section: 'Independent fan project' },
    { link: 'Community guidelines', path: '/community-guidelines', heading: 'Community guidelines', section: 'Report a problem' },
    { link: 'Attribution', path: '/attribution', heading: 'Attribution', section: 'Bee Swarm Simulator Wiki contributors' },
  ];
  for (const policy of pages) {
    await policies.getByRole('link', { name: policy.link, exact: true }).click();
    await expect(page).toHaveURL(policy.path);
    await expect(page.getByRole('heading', { name: policy.heading, level: 1 })).toBeVisible();
    await expect(page.getByRole('heading', { name: policy.section, level: 2 })).toBeVisible();
    await expect(page.getByText('Private beta draft · Owner review pending')).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  }
  await expect(page.getByRole('link', { name: 'Fandom licensing policy' })).toHaveAttribute('href', 'https://www.fandom.com/licensing');
  await expect(page.getByRole('link', { name: 'Creative Commons Attribution-ShareAlike 3.0 Unported' })).toHaveAttribute('href', 'https://creativecommons.org/licenses/by-sa/3.0/');
  const notices = await page.request.get('/asset-licenses.txt');
  expect(notices.ok()).toBe(true);
  expect(await notices.text()).toContain('The Space Grotesk Project Authors');
  await expect(page.locator('body')).toHaveJSProperty('scrollWidth', page.viewportSize()!.width);
});
