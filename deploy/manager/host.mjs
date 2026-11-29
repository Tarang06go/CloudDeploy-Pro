// This fixed SSM document adapter exposes an allowlisted reference image. All credentials stay on the host.
import { get } from 'node:http';
const [, , mode, encoded] = process.argv;
const { actor, action, input = {} } = JSON.parse(Buffer.from(encoded, 'base64url').toString());
const base = 'http://api:3001';
const login = await fetch(base + '/auth/login', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ password: process.env.ADMIN_PASSWORD }),
});
const cookie = login.headers.get('set-cookie')?.split(';')[0];
if (!cookie || !login.ok) throw Error('Operator authentication unavailable');
async function api(path, body, method) {
  const r = await fetch(base + path, {
    method: method || (body ? 'POST' : 'GET'),
    headers: { cookie, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw Error('Platform returned ' + r.status);
  return r.json();
}
const image = 'localhost/clouddeploy-pro-medialab:demo';
async function run() {
  const projects = (await api('/projects')).projects;
  if (mode === 'initialize' || mode === 'probe') {
    const check = await api('/health/ready');
    const media = projects.find((p) => p.name === 'medialab' && p.liveDeployment);
    if (!media || check.status !== 'ready') throw Error('Platform is not ready');
    const identity = await new Promise((resolve, reject) => {
      const req = get(
        'http://gateway:8091/identity',
        { headers: { host: new URL(media.url).hostname } },
        async (res) => {
          try {
            if (res.statusCode !== 200) throw Error('Reference application unavailable');
            let body = '';
            for await (const chunk of res) {
              body += chunk;
              if (body.length > 1024) throw Error('Unexpected identity response');
            }
            resolve(JSON.parse(body).projectId);
          } catch (error) {
            res.destroy();
            reject(error);
          }
        }
      );
      req.setTimeout(5000, () => req.destroy(Error('Reference application timed out')));
      req.on('error', reject);
    });
    if (identity !== media.id) throw Error('Reference application unavailable');
    await api('/projects/' + media.id + '/jobs');
    return {
      ready: true,
      database: check.checks.database,
      engine: check.checks.containerEngine,
      thumbnail: 'reachable',
    };
  }
  if (mode === 'admin') {
    if (action === 'catalog')
      return projects.map(({ id, name, status, healthCheckPath }) => ({
        id,
        name,
        status,
        healthCheckPath,
      }));
    const app = projects.find((p) => p.id === input.id);
    if (!app) throw Error('Unknown project');
    const path = '/projects/' + app.id;
    if (
      action === 'setProbe' &&
      typeof input.path === 'string' &&
      /^\/[A-Za-z0-9/_-]{0,100}$/.test(input.path)
    ) {
      await api(path, { healthCheckPath: input.path }, 'PATCH');
    } else if (action === 'startApp' || action === 'stopApp' || action === 'redeployApp') {
      await api(
        path + '/' + { startApp: 'start', stopApp: 'stop', redeployApp: 'deployments' }[action],
        {}
      );
    } else throw Error('Unknown operation');
    return { accepted: true };
  }
  if (mode !== 'guest' || !/^([a-f0-9]{20})$/.test(actor)) throw Error('Invalid identity');
  const name = 'guest-' + actor;
  const p = projects.find((p) => p.name === name);
  if (p && (p.source.type !== 'image' || p.source.image !== image))
    throw Error('Unexpected application source');
  if (action === 'deploy' && !p) {
    const result = await api('/projects', {
      name,
      source: { type: 'image', image },
      containerPort: 8080,
    });
    return { id: result.deployment.id, status: result.deployment.status };
  }
  if (!p) {
    if (action === 'inspect') return { application: null, releases: [], jobs: [] };
    throw Error('Deploy the approved reference app first');
  }
  const path = '/projects/' + p.id;
  if (action === 'inspect') {
    const [{ deployments }, { jobs }, usage] = await Promise.all([
      api(path + '/deployments'),
      api(path + '/jobs'),
      api(path + '/usage').catch(() => null),
    ]);
    return {
      application: { name: p.name, status: p.status, live: p.liveDeployment?.id, id: p.id },
      usage,
      releases: deployments
        .slice(0, 8)
        .map(({ id, status, createdAt, rollbackOf }) => ({ id, status, createdAt, rollbackOf })),
      jobs: jobs
        .slice(0, 8)
        .map(({ id, status, attempts, durationMs }) => ({ id, status, attempts, durationMs })),
    };
  }
  if (action === 'deploy' || action === 'rollback') {
    if (action === 'rollback' && !/^[0-9a-f-]{36}$/.test(input.id)) throw Error('Invalid release');
    if (
      action === 'rollback' &&
      !(await api(path + '/deployments')).deployments.some(
        (d) => d.id === input.id && d.projectId === p.id
      )
    )
      throw Error('Unknown release');
    const d = await api(
      path + (action === 'deploy' ? '/deployments' : '/rollback'),
      action === 'deploy' ? {} : { deploymentId: input.id }
    );
    return { id: d.id, status: d.status };
  }
  if (action === 'submit') {
    if (
      !p.liveDeployment ||
      !Number.isInteger(input.size) ||
      input.size < 1 ||
      input.size > 2097152
    )
      throw Error('Choose an image up to 2 MiB');
    return api(path + '/jobs', {
      handler: 'thumbnail',
      idempotencyKey: input.key,
      input: {
        filename: 'upload',
        size: input.size,
        contentType: input.type,
        sha256: input.sha256,
      },
    });
  }
  if (!/^[0-9a-f-]{36}$/.test(input.id)) throw Error('Invalid job ID');
  if (action === 'dispatch') return api(path + '/jobs/' + input.id + '/dispatch', {});
  if (action === 'job') return api(path + '/jobs/' + input.id);
  throw Error('Unknown action');
}
console.log(JSON.stringify(await run()));
