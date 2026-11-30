// This fixed SSM document adapter exposes an allowlisted reference image. All credentials stay on the host.
import { get } from 'node:http';
import {
  generateKeyPairSync,
  createPublicKey,
  privateDecrypt,
  createDecipheriv,
} from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
const [, , mode, encoded] = process.argv;
const {
  actor,
  action,
  input = {},
  reference = false,
} = JSON.parse(Buffer.from(encoded, 'base64url').toString());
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
  if (!r.ok) {
    const detail = await r.json().catch(() => ({}));
    throw Object.assign(Error(detail.error?.message || 'Platform returned ' + r.status), {
      status: r.status,
    });
  }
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
    if (action === 'envKey' || action === 'updateEnv') {
      const file = '/tmp/kavyr-env-key.pem';
      let pem;
      try {
        pem = readFileSync(file);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
        writeFileSync(file, privateKey.export({ format: 'pem', type: 'pkcs8' }), {
          mode: 0o600,
          flag: 'wx',
        });
        pem = readFileSync(file);
      }
      if (action === 'envKey') return createPublicKey(pem).export({ format: 'jwk' });
      if (!projects.some((p) => p.id === input.id && p.source.type === 'repo'))
        throw Error('Unknown repository project');
      const decode = (x) => Buffer.from(x, 'base64');
      const key = privateDecrypt({ key: pem, oaepHash: 'sha256' }, decode(input.key));
      const encrypted = decode(input.data),
        cipher = createDecipheriv('aes-256-gcm', key, decode(input.iv));
      cipher.setAuthTag(encrypted.subarray(-16));
      const env = JSON.parse(
        Buffer.concat([cipher.update(encrypted.subarray(0, -16)), cipher.final()]).toString()
      );
      await api('/projects/' + input.id, { env }, 'PATCH');
      return { saved: true };
    }
    if (action === 'deployRepo') {
      const url = String(input.url ?? '')
        .trim()
        .replace(/\/$/, '')
        .replace(/\.git$/i, '');
      if (!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/i.test(url))
        throw Error('Enter a public HTTPS GitHub repository URL.');
      const matches = projects.filter(
        (p) =>
          p.source.type === 'repo' &&
          p.source.repoUrl.toLowerCase() === url.toLowerCase() &&
          (!input.name || p.name === input.name)
      );
      if (matches.length > 1)
        throw Error(
          'Several applications use this repository. Choose an application name under Build overrides.'
        );
      const options = {
        ...(input.branch ? { branch: input.branch } : {}),
        ...(input.composeService ? { composeService: input.composeService } : {}),
        ...(input.dockerfilePath ? { dockerfilePath: input.dockerfilePath } : {}),
      };
      if (matches.length === 1) {
        const app = matches[0],
          route = '/projects/' + app.id;
        if (['building', 'pending', 'deploying'].includes(app.status))
          return { id: app.id, deployment: app.latestDeployment?.id };
        const changes = { ...options, ...(input.port ? { containerPort: input.port } : {}) };
        if (Object.keys(changes).length) await api(route, changes, 'PATCH');
        const release = await api(route + '/deployments', {});
        return { id: app.id, deployment: release.id };
      }
      const result = await api('/projects', {
        ...(input.name ? { name: input.name } : {}),
        source: {
          type: 'repo',
          repoUrl: url,
          ...options,
        },
        ...(input.port ? { containerPort: input.port } : {}),
      });
      return { id: result.project.id, deployment: result.deployment.id };
    }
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
    if (action === 'appDetails') {
      const { deployments } = await api(path + '/deployments');
      const latest = deployments[0];
      const build = latest
        ? await api('/deployments/' + latest.id + '/logs').catch((e) => {
            if (e.status === 404) return null;
            throw e;
          })
        : null;
      const runtime = app.liveDeployment
        ? await api(path + '/logs?tail=30').catch(() => null)
        : null;
      const usage = app.liveDeployment ? await api(path + '/usage').catch(() => null) : null;
      return {
        id: app.id,
        source: app.source,
        status: app.status,
        envKeys: Object.keys(app.env || {}),
        hostname:
          app.liveDeployment && app.source.type === 'repo' ? new URL(app.url).hostname : null,
        buildLog:
          build?.log?.length > 4500
            ? build.log.slice(0, 900) + '\n…\n' + build.log.slice(-3550)
            : build?.log,
        usage,
        runtimeLog: runtime?.log?.slice(-1800),
        releases: deployments.slice(0, 8).map(({ id, status, commitSha, failureReason }) => ({
          id,
          status,
          commitSha,
          failureReason: failureReason?.slice(0, 300),
        })),
      };
    }
    if (action === 'restoreRelease') {
      await api(path + '/rollback', { deploymentId: input.release });
      return { accepted: true };
    }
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
  if (reference && !['inspect', 'submit', 'dispatch', 'job'].includes(action))
    throw Error('Unsupported reference client action');
  const name = reference ? 'medialab' : 'guest-' + actor;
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
try {
  console.log(JSON.stringify(await run()));
} catch (error) {
  if (mode !== 'admin') throw error;
  console.log(
    JSON.stringify({
      operationError:
        action === 'updateEnv'
          ? 'Environment update failed. Check variable names and retry.'
          : String(error.message).slice(0, 350),
    })
  );
}
