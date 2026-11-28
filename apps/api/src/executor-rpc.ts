import { createServer, request } from 'node:http';
import { chmod, unlink } from 'node:fs/promises';
import type { Runtime } from '@cloud-platform/drivers';

const socketPath = '/run/clouddeploy/logs.sock';
async function readRpc(path: string): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const req = request({ socketPath, path, timeout: 4000 }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('error', reject);
      res.on('end', () => {
        if (res.statusCode === 404) resolve(null);
        else if (res.statusCode === 200) resolve(Buffer.concat(chunks).toString());
        else reject(new Error('Executor unavailable'));
      });
    });
    req
      .on('error', reject)
      .on('timeout', () => req.destroy(new Error('Executor timed out')))
      .end();
  });
}
export async function executorPing() {
  await readRpc('/ping');
}
export function executorLogs(
  project: string,
  service: string | null,
  tail: number,
  release?: string
) {
  const query = new URLSearchParams({
    project,
    service: service ?? '',
    tail: String(tail),
    release: release ?? '',
  });
  return readRpc('/logs?' + query);
}
export async function executorUsage(project: string, release?: string) {
  const body = await readRpc(
    '/usage?' + new URLSearchParams({ project, release: release ?? '', tail: '1' })
  );
  return body ? JSON.parse(body) : null;
}
export async function serveLogs(
  runtime: Runtime & { usage: (project: string, release?: string) => Promise<unknown> }
) {
  await unlink(socketPath).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== 'ENOENT') throw err;
  });
  const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://executor');
      if (req.method !== 'GET') {
        res.writeHead(405).end();
        return;
      }
      if (url.pathname === '/ping') {
        await runtime.ping();
        res.end('ok');
        return;
      }
      const params = url.searchParams,
        project = params.get('project') ?? '',
        release = params.get('release') || undefined;
      const service = params.get('service') || null,
        tail = Number(params.get('tail'));
      if (
        !['/usage', '/logs'].includes(url.pathname) ||
        !uuid.test(project) ||
        (release && !uuid.test(release)) ||
        (service && !/^[a-z0-9][a-z0-9_.-]{0,126}$/i.test(service)) ||
        !Number.isInteger(tail) ||
        tail < 1 ||
        tail > 2000
      ) {
        res.writeHead(400).end();
        return;
      }
      if (url.pathname === '/usage') {
        res.end(JSON.stringify(await runtime.usage(project, release)));
        return;
      }
      const log = await runtime.logs(project, service, tail, release);
      res.writeHead(log === null ? 404 : 200).end(log?.slice(-262144));
    } catch {
      res.writeHead(503).end();
    }
  });
  await new Promise<void>((resolve, reject) =>
    server.once('error', reject).listen(socketPath, resolve)
  );
  await chmod(socketPath, 0o666);
  return server;
}
