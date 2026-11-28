import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { clients, handleBatch, objectKey, ThumbnailJobs } from './index.js';

test('quota transaction conflicts retry the same submission token and propagate other failures', async () => {
  const resources = clients({AWS_REGION: 'ap-southeast-2', JOBS_TABLE: 'jobs'});
  const tokens: string[] = [];
  const terminal = Error('permission denied');
  const jobs = new ThumbnailJobs(resources);
  const mock = test.mock.method(resources.ddb, 'send', (command: {input: {ClientRequestToken: string}}) => {
    tokens.push(command.input.ClientRequestToken);
    if (tokens.length === 1) throw Object.assign(Error('quota item is locked'), {
      name: 'TransactionCanceledException', CancellationReasons: [{Code: 'None'}, {Code: 'TransactionConflict'}]
    });
    throw terminal;
  });
  try {
    await assert.rejects(jobs.submit(randomUUID(), {
      handler: 'thumbnail', idempotencyKey: randomUUID(),
      input: { filename: 'sample.png', contentType: 'image/png', size: 1, sha256: '0'.repeat(64) }
    }), terminal);
    assert.equal(tokens.length, 2);
    assert.ok(tokens[0]);
    assert.equal(tokens[0], tokens[1]);
  } finally {
    mock.mock.restore();
  }
});

test('only malformed and transiently failed SQS records return to the queue', async () => {
  const projectId = randomUUID();
  const good = { projectId, id: randomUUID() };
  const retry = { projectId, id: randomUUID() };
  const seen: string[] = [];
  const result = await handleBatch(
    [
      { messageId: 'a', body: JSON.stringify(good) },
      { messageId: 'b', body: JSON.stringify(retry) },
      { messageId: 'c', body: 'invalid' },
    ],
    async (key) => {
      seen.push(key.id);
      if (key.id === retry.id) throw new Error('temporary failure');
    }
  );
  assert.deepEqual(seen, [good.id, retry.id]);
  assert.deepEqual(result.batchItemFailures, [{ itemIdentifier: 'b' }, { itemIdentifier: 'c' }]);
  assert.notEqual(objectKey(good, true), objectKey({ ...good, projectId: randomUUID() }, true));
});
