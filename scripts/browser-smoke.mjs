import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_MODULE || 'playwright-core'
);
const browser = await chromium.launch({
  executablePath: process.env.BROWSER_EXECUTABLE,
  headless: true,
});
const base = 'http://localhost:3000';
try {
  const page = await browser.newPage({
    viewport: { width: 1360, height: 940 },
    deviceScaleFactor: 1,
  });
  await mkdir('docs/images', { recursive: true });
  const frame = async (name) => {
    if (process.env.DEMO_FRAMES) {
      await mkdir(process.env.DEMO_FRAMES, { recursive: true });
      await page.screenshot({ path: process.env.DEMO_FRAMES + '/' + name + '.png' });
    }
  };
  await page.goto(base);
  await page.getByRole('heading', { name: 'Recent deployments' }).waitFor();
  await page.screenshot({ path: 'docs/images/dashboard.png' });
  await frame('01-overview');
  await page.keyboard.press('Control+k');
  await page.getByPlaceholder('Find a section…').fill('compute');
  await page.keyboard.press('Enter');
  const lab = page.frameLocator('iframe[title="MediaLab thumbnail playground"]');
  await lab.getByText('Ready', { exact: true }).waitFor();
  await frame('02-compute');
  await lab.getByRole('button', { name: 'Generate thumbnail' }).click();
  await lab.locator('#output img').waitFor();
  assert.equal(await lab.locator('#output img').evaluate((img) => img.naturalWidth), 320);
  assert.match(await lab.locator('#status').innerText(), /320 × 213/);
  const download = page.waitForEvent('download');
  await lab.getByRole('link', { name: /Download PNG/ }).click();
  assert.equal((await download).suggestedFilename(), 'thumbnail.png');
  await page.screenshot({ path: 'docs/images/medialab.png' });
  await frame('03-thumbnail');
  const nav = page.getByRole('navigation');
  await nav.getByRole('link', { name: 'Deployments' }).click();
  await page.getByRole('heading', { name: 'Traffic routing' }).waitFor();
  await frame('04-deployments');
  await nav.getByRole('link', { name: 'Observability' }).click();
  await page.getByText('MiB in use', { exact: true }).waitFor();
  await page.getByText('App logs', { exact: true }).waitFor();
  await nav.getByRole('link', { name: 'Infrastructure' }).click();
  await page.getByText('Custom service endpoints', { exact: true }).waitFor();
  await nav.getByRole('link', { name: 'Settings' }).click();
  await page.getByText('Secure cookie flag').waitFor();
  await page.getByRole('button', { name: /Light appearance/ }).click();
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
  await page.getByRole('button', { name: /Dark appearance/ }).click();
  await nav.getByRole('link', { name: 'Applications' }).click();
  await page.getByRole('link', { name: 'medialab', exact: true }).click();
  await page.getByText(/Mean processing time/).waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Workspace menu' }).click();
  await nav.getByRole('link', { name: 'Overview' }).click();
  await page.getByRole('heading', { name: 'Recent deployments' }).waitFor();
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  console.log(
    'PASS: workspace navigation, release history, metrics, logs, configuration, themes, command palette, mobile navigation, embedded live thumbnail and PNG download.'
  );
} finally {
  await browser.close();
}
