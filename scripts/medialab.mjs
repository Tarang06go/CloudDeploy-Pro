import { setTimeout as delay } from 'node:timers/promises';
const base = process.env.TEST_API_URL || 'http://localhost:3001';
let adminCookie = process.env.DEMO_ADMIN_COOKIE;
if (!adminCookie && process.env.ADMIN_PASSWORD) {
  const login = await fetch(base + '/auth/login', {
    method: 'POST', headers: {'content-type':'application/json'},
    body: JSON.stringify({password: process.env.ADMIN_PASSWORD})
  });
  if (!login.ok) throw Error('Operator login failed');
  adminCookie = login.headers.get('set-cookie')?.split(';')[0];
}
async function call(path, init = {}) {
  const r = await fetch(base + path, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...(adminCookie ? { cookie: adminCookie } : {}),
    },
  });
  if (!r.ok) throw Error('Platform returned ' + r.status + ' for ' + path);
  return r.json();
}
const projects = await call('/projects');
let project = projects.projects.find((p) => p.name === 'medialab');
const image = 'localhost/clouddeploy-pro-medialab:demo';
if (project && project.source.image !== image)
  throw Error('The name medialab is already in use by a different project');
if (project?.desiredState === 'running' && process.env.DEMO_IMAGE_ID &&
    project.liveDeployment?.imageRef === process.env.DEMO_IMAGE_ID) {
  console.log(project.url);
  process.exit(0);
}
const deployment = project
  ? await call('/projects/' + project.id + '/deployments', { method: 'POST', body: '{}' })
  : null;
if (!project)
  ({ project } = await call('/projects', {
    method: 'POST',
    body: JSON.stringify({
      name: 'medialab',
      source: { type: 'image', image },
      containerPort: 8080,
    }),
  }));
const id = deployment?.id || project.latestDeployment.id;
for (let i = 0; i < 180; i++) {
  const d = await call('/deployments/' + id);
  if (d.status === 'live') {
    console.log(project.url);
    process.exit(0);
  }
  if (d.status === 'failed') throw Error(d.failureReason);
  await delay(1000);
}
throw Error('Timed out waiting for MediaLab deployment');
