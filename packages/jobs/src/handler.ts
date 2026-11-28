import { handleBatch, ThumbnailJobs } from './index.js';
const jobs = new ThumbnailJobs();
type Record = { messageId: string; body: string; eventSourceARN?: string };
export async function handler(event: { Records?: Record[]; task?: string }) {
  if (event.task === 'recover') {
    await jobs.recover();
    return;
  }
  const records = event.Records;
  if (!records) throw Error('Expected SQS invocation');
  if (records[0]?.eventSourceARN === process.env.DEAD_QUEUE_ARN)
    return handleBatch(records, (k) => jobs.deadLetter(k));
  return handleBatch(records, (k) => jobs.process(k));
}
