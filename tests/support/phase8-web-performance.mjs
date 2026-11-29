// Run against a local production Next.js server with the default offline guest settings.
import { chromium, devices } from '@playwright/test';
const origin = new URL(process.env.BUZZILLION_PERF_ORIGIN ?? 'http://127.0.0.1:3127');
if (!['127.0.0.1', 'localhost'].includes(origin.hostname)) throw new Error('Use a loopback origin.');
const browser = await chromium.launch({
  executablePath: process.env.BUZZILLION_CHROMIUM_PATH || undefined,
});
try {
  const samples = [];
  for (let i = 0; i < 5; i++) {
    const context = await browser.newContext(devices['Pixel 7']);
    const page = await context.newPage();
    await page.addInitScript(() => {
      window.benchmarkMetrics = { lcp: 0, cls: 0 };
      new PerformanceObserver(list => {
        window.benchmarkMetrics.lcp = list.getEntries().at(-1)?.startTime ?? 0;
      }).observe({ type: 'largest-contentful-paint', buffered: true });
      new PerformanceObserver(list => {
        for (const entry of list.getEntries()) {
          if (!entry.hadRecentInput) window.benchmarkMetrics.cls += entry.value;
        }
      }).observe({ type: 'layout-shift', buffered: true });
    });
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false, latency: 100, downloadThroughput: 1_500_000 / 8, uploadThroughput: 750_000 / 8,
    });
    await page.goto(origin.href);
    await page.waitForFunction(() => window.benchmarkMetrics.lcp > 0);
    const metrics = await page.evaluate(() => ({
      ...window.benchmarkMetrics,
      scriptBytes: performance.getEntriesByType('resource').filter(entry => entry.name.includes('/_next/static/') && entry.name.endsWith('.js'))
        .reduce((bytes, entry) => bytes + entry.encodedBodySize, 0),
      documentTtfbMs: performance.getEntriesByType('navigation')[0].responseStart,
    }));
    samples.push(metrics);
    await context.close();
  }
  const median = key => +samples.map(sample => sample[key]).sort((a,b) => a-b)[2].toFixed(2);
  console.log(JSON.stringify({ samples: samples.length, emulation: 'Pixel 7, 4x CPU, 1.5 Mbps, 100 ms latency',
    medianLcpMs: median('lcp'), medianCls: median('cls'), medianScriptBytes: median('scriptBytes'),
    medianDocumentTtfbMs: median('documentTtfbMs') }, null, 2));
} finally {
  await browser.close();
}
