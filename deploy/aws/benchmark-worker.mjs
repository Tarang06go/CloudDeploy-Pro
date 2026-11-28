import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { SendMessageCommand } from '@aws-sdk/client-sqs';
import { ThumbnailJobs } from '../../packages/jobs/dist/index.js';

for (const key of ['AWS_REGION', 'JOBS_QUEUE_URL', 'JOBS_TABLE', 'JOBS_BUCKET']) {
  assert.ok(process.env[key], 'Missing ' + key);
}
const jobs = new ThumbnailJobs();
const projectId = randomUUID();
const data = await readFile(new URL('../../apps/medialab/public/sample.png', import.meta.url));
const input = { filename: 'sample.png', contentType: 'image/png', size: data.length,
  sha256: createHash('sha256').update(data).digest('hex') };
const submit = () => jobs.submit(projectId, { handler: 'thumbnail', idempotencyKey: randomUUID(), input });
const key = job => ({ projectId, id: job.jobId });
async function upload(job) {
  const form = new FormData();
  for (const [name, value] of Object.entries(job.uploadFields)) form.append(name, value);
  form.append('file', new Blob([data], { type: input.contentType }), input.filename);
  const response = await fetch(job.uploadUrl, { method: 'POST', body: form });
  assert.ok(response.ok, 'S3 POST ' + response.status);
}
async function wait(job, matches, timeout = 120000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const row = await jobs.get(key(job));
    if (matches(row)) return row;
    await delay(1000);
  }
  throw Error('Timed out waiting for ' + job.jobId);
}
const complete = row => row.status === 'completed';
function send(job) {
  return jobs.resources.sqs.send(new SendMessageCommand({
    QueueUrl: process.env.JOBS_QUEUE_URL, MessageBody: JSON.stringify(key(job))
  }));
}
const start = performance.now();
const results = await Promise.all(Array.from({length: 8}, async () => {
  const job = await submit();
  await upload(job);
  await jobs.dispatch(key(job));
  const row = await wait(job, complete);
  const view = await jobs.view(row);
  const res = await fetch(view.downloadUrl);
  assert.equal(res.status, 200);
  const png = Buffer.from(await res.arrayBuffer());
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [320, 213]);
  return {job, row};
}));
console.log(JSON.stringify({parallelJobs: results.length, elapsedMs: Math.round(performance.now()-start)}));
const {job, row} = results[0];
await Promise.all([send(job), send(job)]);
// Withhold the next input until the worker has recorded a transient S3 failure.
const retry = await submit();
await send(retry);
await wait(retry, r => r.status === 'queued' && r.attempts === 1);
await upload(retry);
const recovered = await wait(retry, complete, 300000);
assert.equal(recovered.attempts, 2);
const replayed = await jobs.get(key(job));
assert.equal(replayed.attempts, 1);
assert.equal(replayed.updatedAt, row.updatedAt);
console.log(JSON.stringify({retriedAttempts: recovered.attempts, replayedAttempts: replayed.attempts}));
