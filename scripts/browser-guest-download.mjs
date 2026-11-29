import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { createRequire } from 'node:module';

// Build the Pages export with manager.test, login.test and a fixture client ID.
// Edge exercises the real UI against deterministic responses without launching AWS.
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_MODULE || 'playwright-core'
);
const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE });
let uploaded = false;
const server = createServer(async (req, res) => {
  if (req.method !== 'POST' || req.url !== '/upload') {
    res.writeHead(404).end();
    return;
  }
  const parts = [];
  for await (const part of req) parts.push(part);
  uploaded = Buffer.concat(parts).includes(await readFile('apps/medialab/public/sample.png'));
  res.writeHead(uploaded ? 204 : 400).end();
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
try {
  const page = await browser.newPage();
  const origin = `http://127.0.0.1:${server.address().port}`;
  const base = '/CloudDeploy-Pro/workspace/';
  const root = resolve('showcase/workspace');
  const png = await readFile('apps/medialab/public/sample.png');
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  let released = false,
    dispatched = false,
    contention = true;
  const snapshot = { application: { id: 'app', live: 'release' }, releases: [], jobs: [] };
  const commands = new Map();
  await page.route('**/*', async (route) => {
    const request = route.request(),
      url = new URL(request.url());
    const json = (data, status = 200) => route.fulfill({ status, json: data });
    if (url.origin === origin && url.pathname.startsWith(base)) {
      const path = resolve(
        root,
        '.' + url.pathname.slice(base.length - 1) + (url.pathname.endsWith('/') ? 'index.html' : '')
      );
      assert.ok(path.startsWith(root + sep));
      const types = {
        '.html': 'text/html',
        '.js': 'application/javascript',
        '.css': 'text/css',
        '.txt': 'text/plain',
        '.svg': 'image/svg+xml',
      };
      return route.fulfill({ body: await readFile(path), contentType: types[extname(path)] });
    }
    if (url.origin === 'https://login.test')
      return json({ access_token: 'fixture', expires_in: 900 });
    if (url.origin === origin && url.pathname === '/upload') return route.continue();
    if (url.origin === 'https://objects.test' && url.pathname === '/png' && dispatched)
      return route.fulfill({ body: png, contentType: 'image/png' });
    if (url.origin !== 'https://manager.test') return route.abort();
    if (url.pathname === '/environment')
      return json({
        role: 'guest',
        phase: released ? 'released' : 'ready',
        checked: Date.now() / 1000,
        expires: Date.now() / 1000 + 600,
      });
    const { action, command } = request.postDataJSON();
    if (action === 'result') return json({ status: 'Success', data: commands.get(command) });
    if (action === 'submit' && contention) {
      contention = false;
      return json({ message: 'Wait before submitting another operation.' }, 429);
    }
    if (action === 'dispatch') dispatched = uploaded;
    const responses = {
      inspect: snapshot,
      submit: { jobId: 'test-job', uploadUrl: origin + '/upload', uploadFields: {} },
      dispatch: {},
      job: {
        status: 'completed',
        attempts: 1,
        downloadUrl: 'https://objects.test/png',
        width: 320,
        height: 213,
        durationMs: 12,
      },
    };
    assert.ok(action in responses);
    const id = String(commands.size + 1);
    commands.set(id, responses[action]);
    return json({ command: id }, 202);
  });
  await page.addInitScript(() =>
    sessionStorage.setItem(
      'kavyr-oauth',
      JSON.stringify({ state: 'browser-test', verifier: 'fixture', time: Date.now() })
    )
  );
  await page.goto(origin + base + 'compute/?code=test&state=browser-test');
  await page.locator('input[type=file]').setInputFiles('apps/medialab/public/sample.png');
  await page.getByRole('button', { name: 'Generate thumbnail' }).click();
  const link = page.getByRole('link', { name: /Download PNG/ });
  await link.waitFor({ timeout: 35000 }).catch(async (error) => {
    console.error(await page.locator('main').innerText(), {
      uploaded,
      dispatched,
      commands: [...commands.keys()],
      errors,
    });
    throw error;
  });
  released = true;
  await page.getByText('released', { exact: true }).waitFor({ timeout: 15000 });
  const [download] = await Promise.all([page.waitForEvent('download'), link.click()]);
  assert.equal(download.suggestedFilename(), 'thumbnail.png');
  assert.deepEqual(await readFile(await download.path()), png);
  assert.equal(dispatched, true);
  assert.deepEqual(errors, []);
  console.log(
    'Edge passed: upload, contention retry, dispatch, completion, expiry and byte-identical PNG download (fixture services).'
  );
} finally {
  server.close();
  await browser.close();
}
