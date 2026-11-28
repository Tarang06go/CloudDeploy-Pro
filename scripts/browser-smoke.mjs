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
try {
  const projects = await (await fetch('http://localhost:3001/projects')).json();
  const project = projects.projects.find((p) => p.name === 'medialab');
  assert.equal(project?.liveDeployment?.status, 'live');
  const page = await browser.newPage({
    viewport: { width: 1360, height: 940 },
    deviceScaleFactor: 1,
  });
  await page.goto(project.url);
  const frame = async (name) => {
    if (process.env.DEMO_FRAMES) await page.screenshot({path: process.env.DEMO_FRAMES + '/' + name + '.png'});
  };
  await page.getByText('Ready', {exact:true}).waitFor();
  await frame('01-source');
  await page.getByRole('button', { name: 'Generate thumbnail' }).click();
  await page.waitForFunction(() => document.querySelector('#output img')?.naturalWidth === 320);
  await page.waitForFunction(() =>
    document.querySelector('#jobs')?.textContent.includes('completed')
  );
  const result = await page.locator('#status').innerText();
  assert.match(result, /320 × 213 px/);
  await mkdir('docs/images', { recursive: true });
  await page.screenshot({ path: 'docs/images/medialab.png', fullPage: true });
  await frame('02-result');
  await page.goto('http://localhost:3000/projects/' + project.id);
  await page.getByText(/Mean processing time/).waitFor();
  await page.getByText(/MiB in use/).waitFor();
  await page.screenshot({ path: 'docs/images/dashboard.png', fullPage: true });
  await frame('03-release');
  await page.getByText(/Mean processing time/).scrollIntoViewIfNeeded();
  await frame('04-jobs');
  console.log(
    'Browser verified MediaLab, thumbnail history, dashboard CPU/memory and jobs.',
    result
  );
} finally {
  await browser.close();
}
