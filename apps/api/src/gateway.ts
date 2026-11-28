import { createServer, request } from 'node:http';
import { lookup } from 'node:dns/promises';

// Listen only on the ingress interface. Project bridges are for outbound proxying.
const ingress = (await lookup('gateway', { family: 4 })).address;
if (!ingress) throw new Error('Missing ingress interface eth0');
const [min, max] = (process.env.APP_PORT_RANGE ?? '8001-8050').split('-').map(Number);
if (!min || !max || min > max || max > 65535) throw new Error('Invalid gateway port range');
for (const port of [...Array.from({ length: max - min + 1 }, (_, i) => min + i), 8091]) {
  createServer(async (client, response) => {
    try {
      const domainRoute = port === 8091;
      const route = await fetch(
        domainRoute ? 'http://api:3001/routes/resolve' : 'http://api:3001/routes/port/' + port,
        {
          signal: AbortSignal.timeout(3000),
          headers: domainRoute ? { 'x-forwarded-host': client.headers.host || '' } : {},
        }
      );
      if (!route.ok) {
        response.writeHead(route.status === 404 ? 404 : 503).end('App unavailable');
        return;
      }
      const resolved = route.headers.get('x-cp-upstream')?.split(':');
      const target =
        domainRoute && resolved
          ? { host: resolved[0], port: Number(resolved[1]) }
          : ((await route.json()) as { host: string; port: number });
      const headers = { ...client.headers, connection: 'close' };
      if (headers.cookie)
        headers.cookie = headers.cookie
          .split(';')
          .filter((c) => !c.trimStart().startsWith('cp_session='))
          .join(';');
      const upstream = request(
        {
          hostname: target.host,
          port: target.port,
          path: client.url,
          method: client.method,
          headers,
        },
        (result) => {
          if (result.headers['set-cookie'])
            result.headers['set-cookie'] = result.headers['set-cookie'].filter(
              (c) => !c.trimStart().startsWith('cp_session=')
            );
          response.writeHead(result.statusCode ?? 502, result.headers);
          result.pipe(response);
        }
      );
      upstream.setTimeout(30000, () => upstream.destroy());
      upstream.on('error', () => {
        if (!response.headersSent) response.writeHead(502);
        response.end();
      });
      response.on('close', () => upstream.destroy());
      client.pipe(upstream);
    } catch {
      response.writeHead(503).end('Route unavailable');
    }
  }).listen(port, ingress);
}

// Workload access is limited to the jobs API. Require a project credential even in local mode.
createServer((client, res) => {
  // Parse the path first. The upstream server normalizes dot segments too.
  const raw = client.url ?? '';
  if (
    raw.includes('..') || raw.includes('%') || raw.includes('\\') ||
    !client.headers.authorization?.startsWith('Bearer ') ||
    !/^\/api\/projects\/[0-9a-f-]{36}\/jobs(?:\/[0-9a-f-]{36}(?:\/dispatch)?)?(?:\?[^#]*)?$/.test(
      client.url ?? ''
    )
  ) {
    res.writeHead(403).end();
    return;
  }
  const upstream = request(
    {
      hostname: 'api',
      port: 3001,
      path: client.url,
      method: client.method,
      headers: { authorization: client.headers.authorization, 'content-type': 'application/json' },
    },
    (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers);
      r.pipe(res);
    }
  );
  upstream.on('error', () => res.writeHead(502).end());
  client.pipe(upstream);
}).listen(8090);
