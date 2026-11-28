import { createServer, request } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const project = process.env.CLOUDDEPLOY_PROJECT_ID;
const token = process.env.CLOUDDEPLOY_JOB_TOKEN;
const api = process.env.CLOUDDEPLOY_API;
if (!project || !token || !api) throw Error('MediaLab requires a CloudDeploy project identity');
const files = new Map([
  ['/', 'index.html'],
  ['/studio.js', 'studio.js'],
  ['/style.css', 'style.css'],
  ['/sample.png', 'sample.png'],
  ['/sdk.js', 'sdk.js'],
]);
const mime = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript',
  css: 'text/css',
  png: 'image/png',
};
createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://medialab');
    if (url.pathname === '/identity') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ projectId: project }));
      return;
    }
    // Forward only this application's job methods. Credentials stay on the server.
    const prefix = '/api/projects/' + project + '/jobs';
    if (
      url.pathname === prefix ||
      (url.pathname.startsWith(prefix + '/') &&
        /^[0-9a-f-]{36}(?:\/dispatch)?$/.test(url.pathname.slice(prefix.length + 1)))
    ) {
      if (
        req.method !== 'GET' &&
        (req.method !== 'POST' ||
          !req.headers['content-type']?.startsWith('application/json') ||
          (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host))
      ) {
        res.writeHead(403).end();
        return;
      }
      const upstream = request(
        new URL(url.pathname + url.search, api),
        {
          method: req.method,
          headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        },
        (r) => {
          res.writeHead(r.statusCode ?? 502, {
            'content-type': 'application/json',
            'cache-control': 'no-store',
          });
          r.pipe(res);
        }
      );
      upstream.on('error', () => res.writeHead(502).end());
      req.pipe(upstream);
      return;
    }
    const file = files.get(url.pathname);
    if (req.method !== 'GET' || !file) {
      res.writeHead(404).end();
      return;
    }
    const data = await readFile(fileURLToPath(new URL('public/' + file, import.meta.url)));
    res
      .writeHead(200, {
        'content-type': mime[file.split('.').pop()],
        'X-Content-Type-Options': 'nosniff',
      })
      .end(data);
  } catch {
    res.writeHead(500).end();
  }
}).listen(Number(process.env.PORT || 8080), '0.0.0.0');
