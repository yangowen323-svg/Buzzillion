import { expect, test } from '@playwright/test';

test('sends matching script nonces, blocks framing, and keeps the lobby interactive', async ({ page }) => {
  const initial = await page.goto('/');
  expect(initial).not.toBeNull();
  const headers = await initial!.allHeaders();
  const nonce = /'nonce-([^']+)'/.exec(headers['content-security-policy'] ?? '')?.[1];
  expect(nonce).toBeTruthy();
  expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(headers['cache-control']).toContain('no-store');
  expect(headers['x-powered-by']).toBeUndefined();
  expect(await page.locator('script').evaluateAll((nodes, value) => nodes.some(node =>
    node instanceof HTMLScriptElement && node.nonce === value,
  ), nonce)).toBe(true);
  await page.getByRole('button', { name: 'Play Classic' }).click();
  await expect(page.getByRole('timer')).toBeVisible();
  const refreshed = await page.reload();
  expect((await refreshed!.allHeaders())['content-security-policy']).not.toContain(`'nonce-${nonce}'`);
});
