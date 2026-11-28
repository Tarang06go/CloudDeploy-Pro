import { setTimeout as delay } from 'node:timers/promises';
const base = process.env.TEST_API_URL || 'http://localhost:3001';
async function call(path, init = {}) {
  const r = await fetch(base + path, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...(process.env.DEMO_ADMIN_COOKIE ? { cookie: process.env.DEMO_ADMIN_COOKIE } : {}),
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
