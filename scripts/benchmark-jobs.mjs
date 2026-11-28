import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { SQSClient, SendMessageCommand } from '@aws-sdk/client-sqs';
import { CloudDeployClient } from '../packages/sdk/dist/index.js';

const base = 'http://127.0.0.1:3001';
const request = async (path, method, body) => {
  const r = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  assert.ok(r.ok, method + ' ' + path + ' ' + r.status);
  return r.json();
};
const created = await request('/projects', 'POST', {
  name: 'jobs-' + randomUUID().slice(0, 8),
  source: { type: 'image', image: 'nginx:stable-alpine' },
  containerPort: 80,
});
const project = created.project.id,
  sdk = new CloudDeployClient({ baseUrl: base, projectId: project });
const data = await readFile(new URL('../apps/medialab/public/sample.png', import.meta.url));
const file = new File([data], 'sample.png', { type: 'image/png' });
try {
  const start = performance.now();
  const ids = await Promise.all(Array.from({ length: 8 }, () => sdk.upload(file)));
  const jobs = await Promise.all(ids.map((id) => sdk.waitForJob(id)));
  const elapsedMs = Math.round(performance.now() - start);
  for (const job of jobs) {
    assert.equal(job.status, 'completed', job.error);
    assert.equal(job.width, 320);
    const image = await fetch(job.downloadUrl);
    assert.equal(image.status, 200);
    const bytes = Buffer.from(await image.arrayBuffer());
    assert.equal(bytes.readUInt32BE(16), 320);
    assert.equal(bytes.readUInt32BE(20), 213);
    assert.equal(bytes.length, job.outputBytes);
  }
  const key = randomUUID(),
    cmd = {
      idempotencyKey: key,
      handler: 'thumbnail',
      input: {
        filename: 'sample.png',
        size: file.size,
        contentType: file.type,
        sha256: createHash('sha256').update(data).digest('hex'),
      },
    };
  const submitted = await Promise.all([sdk.submitJob(cmd), sdk.submitJob(cmd)]);
  assert.equal(submitted[0].jobId, submitted[1].jobId);
  await assert.rejects(sdk.submitJob({ ...cmd, input: { ...cmd.input, filename: 'other.png' } }));
  // Intentionally omit the dispatch callback. Recovery must eventually enqueue the object.
  const fields = new FormData();
  Object.entries(submitted[0].uploadFields).forEach(([k, v]) => fields.append(k, v));
  fields.append('file', file);
  assert.ok((await fetch(submitted[0].uploadUrl, { method: 'POST', body: fields })).ok);
  const recovered = await sdk.waitForJob(key);
  assert.equal(recovered.status, 'completed');
  const sqs = new SQSClient({
    region: 'us-east-1',
    endpoint: 'http://localhost:5008',
    credentials: { accessKeyId: 'local', secretAccessKey: 'local' },
  });
  const queue = 'http://localhost:5008/123456789012/thumbnail';
  for (let i = 0; i < 2; i++)
    await sqs.send(
      new SendMessageCommand({
        QueueUrl: queue,
        MessageBody: JSON.stringify({ projectId: project, id: key }),
      })
    );
  await new Promise((r) => setTimeout(r, 3500));
  const replay = await sdk.getJob(key);
  assert.equal(replay.attempts, 1);
  assert.equal(replay.updatedAt, recovered.updatedAt);
  assert.equal((await sdk.listJobs()).jobs.length, 9);
  const unauthorized = await fetch(base + '/projects/' + project + '/jobs', {
    headers: { authorization: 'Bearer invalid' },
  });
  assert.equal(unauthorized.status, 403);
  const bad = await sdk.submitJob({
    ...cmd,
    idempotencyKey: randomUUID(),
    input: { ...cmd.input, sha256: '0'.repeat(64) },
  });
  const corruptForm = new FormData();
  for (const [name, value] of Object.entries(bad.uploadFields)) corruptForm.append(name, value);
  corruptForm.append('file', file);
  assert.ok((await fetch(bad.uploadUrl, { method: 'POST', body: corruptForm })).ok);
  await request('/projects/' + project + '/jobs/' + bad.jobId + '/dispatch', 'POST', {});
  const invalid = await sdk.waitForJob(bad.jobId);
  assert.equal(invalid.status, 'failed');
  assert.match(invalid.error, /checksum/i);
  const exhausted = await sdk.submitJob({ ...cmd, idempotencyKey: randomUUID() });
  await sqs.send(
    new SendMessageCommand({
      QueueUrl: queue + '-dead',
      MessageBody: JSON.stringify({ projectId: project, id: exhausted.jobId }),
    })
  );
  assert.equal((await sdk.waitForJob(exhausted.jobId)).status, 'dead_letter');
  console.log(
    JSON.stringify(
      {
        projects: 1,
        parallelJobs: 8,
        elapsedMs,
        jobsPerSecond: Number((8000 / elapsedMs).toFixed(2)),
        recoveredUploads: 1,
        replayAttempts: replay.attempts,
        output: [320, 213],
      },
      null,
      2
    )
  );
} finally {
  await request('/projects/' + project, 'DELETE');
}
