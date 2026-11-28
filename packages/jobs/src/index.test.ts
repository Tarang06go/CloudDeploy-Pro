import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { handleBatch, objectKey } from './index.js';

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
