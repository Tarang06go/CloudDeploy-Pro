import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_MODULE || 'playwright-core'
);
const base = 'https://tarang06go.github.io/CloudDeploy-Pro/';
const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE });
try {
  for (const width of [1360, 390]) {
    const page = await browser.newPage({
      viewport: { width, height: width === 390 ? 844 : 940 },
      reducedMotion: 'reduce',
    });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const requests = [];
    page.on('request', (r) => requests.push(r.url()));
    assert.equal((await page.goto(base)).status(), 200);
    await page.getByRole('heading', { name: /from code to cloud/i }).waitFor();
    if (width === 1360) await page.screenshot({ path: 'docs/images/showcase.png' });
    await page
      .getByRole('link', { name: /open dashboard/i })
      .last()
      .click();
    await page.getByRole('heading', { name: 'Workspace overview' }).waitFor();
    for (const name of [
      'Applications',
      'Deployments',
      'Compute',
      'Observability',
      'Infrastructure',
      'Settings',
      'Overview',
    ]) {
      if (width === 390) await page.getByRole('button', { name: 'Workspace menu' }).click();
      await page.getByRole('navigation').getByRole('link', { name, exact: true }).click();
      await page
        .getByRole('heading', {
          name: name === 'Overview' ? 'Workspace overview' : name,
          exact: true,
        })
        .waitFor();
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    assert(!requests.some((url) => /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/)/.test(url)));
    assert.deepEqual(errors, []);
    await page.close();
    console.log(
      'PASS public HTTPS, real workspace navigation, no loopback requests, ' + width + 'px'
    );
  }
} finally {
  await browser.close();
}
