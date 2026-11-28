import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  type QueryCommandOutput,
  TransactWriteCommand,
  QueryCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import {
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { SendMessageCommand, SQSClient } from '@aws-sdk/client-sqs';
import sharp from 'sharp';
import { z } from 'zod';

import {
  jobSubmitSchema as submission,
  type JobSubmitRequest as Submission,
} from '@cloud-platform/contracts';
export { submission };
export type State = 'pending' | 'queued' | 'processing' | 'completed' | 'failed' | 'dead_letter';
export type JobKey = { projectId: string; id: string };
export type Job = JobKey & {
  status: State;
  input: Submission['input'];
  fingerprint: string;
  createdAt: string;
  updatedAt: string;
  expires: number;
  attempts: number;
  durationMs?: number;
  outputBytes?: number;
  widthPx?: number;
  heightPx?: number;
  failureReason?: string;
};
export class JobError extends Error {
  constructor(
    readonly code: number,
    message: string
  ) {
    super(message);
  }
}
const conditional = (e: unknown) => (e as Error)?.name === 'ConditionalCheckFailedException';
const missing = (e: unknown) =>
  (e as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode === 404;
export const objectKey = (k: JobKey, output = false) =>
  (output ? 'output' : 'input') + '/' + k.projectId + '/' + k.id;
export function clients(env = process.env) {
  const region = env.AWS_REGION || 'us-east-1';
  const s3Options = { region, forcePathStyle: !!env.S3_ENDPOINT };
  return {
    ddb: DynamoDBDocumentClient.from(new DynamoDBClient({ region, endpoint: env.DDB_ENDPOINT })),
    s3: new S3Client({ ...s3Options, endpoint: env.S3_ENDPOINT }),
    signer: new S3Client({ ...s3Options, endpoint: env.PUBLIC_S3_ENDPOINT || env.S3_ENDPOINT }),
    sqs: new SQSClient({ region, endpoint: env.SQS_ENDPOINT }),
    bucket: env.JOBS_BUCKET!,
    table: env.JOBS_TABLE!,
    queue: env.JOBS_QUEUE_URL!,
  };
}
export class ThumbnailJobs {
  constructor(readonly resources = clients()) {}
  private async writeSubmission(command: TransactWriteCommand) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.resources.ddb.send(command);
      } catch (error) {
        const failure = error as { name?: string; CancellationReasons?: { Code?: string }[] };
        const conflict = failure.name === 'TransactionCanceledException' &&
          failure.CancellationReasons?.some(reason => reason.Code === 'TransactionConflict');
        if (!conflict || attempt >= 6) throw error;
        await delay((1 + Math.random()) * 25 * 2 ** attempt);
      }
    }
  }
  async get(key: JobKey): Promise<Job | undefined> {
    const { ddb, table } = this.resources;
    return (await ddb.send(new GetCommand({ TableName: table, Key: key, ConsistentRead: true })))
      .Item as Job | undefined;
  }
  async submit(projectId: string, data: unknown) {
    const form = submission.parse(data);
    const key = { projectId, id: form.idempotencyKey };
    const fingerprint = createHash('sha256').update(JSON.stringify(form.input)).digest('hex');
    const now = new Date().toISOString();
    const job: Job = {
      ...key,
      input: form.input,
      fingerprint,
      status: 'pending',
      attempts: 0,
      createdAt: now,
      updatedAt: now,
      expires: Math.floor(Date.now() / 1000) + 7 * 86400,
    };
    const { table, signer, bucket } = this.resources;
    let stored = job;
    try {
      await this.writeSubmission(
        new TransactWriteCommand({
          ClientRequestToken: randomUUID(),
          TransactItems: [
            {
              Put: { TableName: table, Item: job, ConditionExpression: 'attribute_not_exists(id)' },
            },
            {
              Update: {
                TableName: table,
                Key: { projectId: 'quota/' + projectId, id: now.slice(0, 10) },
                UpdateExpression: 'SET expires=:expires ADD submitted :one',
                ConditionExpression: 'attribute_not_exists(submitted) OR submitted < :limit',
                ExpressionAttributeValues: { ':expires': job.expires, ':one': 1, ':limit': 100 },
              },
            },
          ],
        })
      );
    } catch (e) {
      if ((e as Error).name !== 'TransactionCanceledException') throw e;
      const previous = await this.get(key);
      if (!previous) {
        const reasons = (e as { CancellationReasons?: { Code: string }[] }).CancellationReasons;
        if (reasons?.[1]?.Code === 'ConditionalCheckFailed')
          throw new JobError(429, 'Daily project limit of 100 uploads reached');
        throw e;
      }
      if (previous.fingerprint !== fingerprint)
        throw new JobError(409, 'Idempotency key already used for a different image');
      stored = previous;
    }
    if (stored.status !== 'pending') return { jobId: key.id, status: stored.status };
    const upload = await createPresignedPost(signer, {
      Bucket: bucket,
      Key: objectKey(key),
      Expires: 300,
      Fields: { 'Content-Type': form.input.contentType },
      Conditions: [
        ['content-length-range', form.input.size, form.input.size],
        ['eq', '$Content-Type', form.input.contentType],
      ],
    });
    return {
      jobId: key.id,
      status: stored.status,
      uploadUrl: upload.url,
      uploadFields: upload.fields,
    };
  }
  async view(job: Job) {
    const {
      id,
      projectId,
      status,
      input,
      createdAt,
      updatedAt,
      attempts,
      durationMs,
      widthPx,
      heightPx,
      outputBytes,
      failureReason,
    } = job;
    const { signer, bucket } = this.resources;
    return {
      id,
      projectId,
      status,
      input,
      createdAt,
      updatedAt,
      attempts,
      durationMs,
      width: widthPx,
      height: heightPx,
      outputBytes,
      error: failureReason,
      downloadUrl:
        job.status === 'completed'
          ? await getSignedUrl(
              signer,
              new GetObjectCommand({ Bucket: bucket, Key: objectKey(job, true) }),
              { expiresIn: 300 }
            )
          : null,
    };
  }
  async list(projectId: string, cursor?: string) {
    const { ddb, table } = this.resources;
    const page = await ddb.send(
      new QueryCommand({
        TableName: table,
        KeyConditionExpression: 'projectId=:p',
        ExpressionAttributeValues: { ':p': projectId },
        Limit: 50,
        ExclusiveStartKey: cursor ? { projectId, id: z.string().uuid().parse(cursor) } : undefined,
      })
    );
    return {
      jobs: await Promise.all((page.Items ?? []).map((j) => this.view(j as Job))),
      nextCursor: page.LastEvaluatedKey?.id ?? null,
    };
  }
  private async update(
    key: JobKey,
    condition: string,
    set: string,
    values: Record<string, unknown>
  ) {
    const { ddb, table } = this.resources;
    try {
      await ddb.send(
        new UpdateCommand({
          TableName: table,
          Key: key,
          ConditionExpression: condition,
          UpdateExpression: 'SET updatedAt=:now, ' + set,
          ExpressionAttributeNames: { '#s': 'status' },
          ExpressionAttributeValues: { ...values, ':now': new Date().toISOString() },
        })
      );
      return true;
    } catch (e) {
      if (conditional(e)) return false;
      throw e;
    }
  }
  async dispatch(key: JobKey) {
    const job = await this.get(key);
    if (job?.status !== 'pending') return;
    const { bucket, s3, sqs, queue } = this.resources;
    try {
      await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: objectKey(key) }));
    } catch (e) {
      if (!missing(e)) throw e;
      if (Date.now() - Date.parse(job.createdAt) > 3600000)
        await this.update(key, '#s=:p', '#s=:f, failureReason=:msg', {
          ':p': 'pending',
          ':f': 'failed',
          ':msg': 'Upload expired',
        });
      return;
    }
    // Send before marking queued. Reconciliation may send again after a crash.
    await sqs.send(new SendMessageCommand({ QueueUrl: queue, MessageBody: JSON.stringify(key) }));
    await this.update(key, '#s=:p', '#s=:q', { ':p': 'pending', ':q': 'queued' });
  }
  async recover() {
    const { ddb, table } = this.resources;
    let start;
    do {
      const page: QueryCommandOutput = await ddb.send(
        new QueryCommand({
          TableName: table,
          IndexName: 'byStatus',
          KeyConditionExpression: '#s=:p',
          ExpressionAttributeNames: { '#s': 'status' },
          ExpressionAttributeValues: { ':p': 'pending' },
          Limit: 25,
          ExclusiveStartKey: start,
        })
      );
      for (const item of page.Items ?? [])
        await this.dispatch({ projectId: item.projectId, id: item.id });
      start = page.LastEvaluatedKey;
    } while (start);
  }
  async process(key: JobKey) {
    const job = await this.get(key);
    if (!job || ['completed', 'failed', 'dead_letter'].includes(job.status)) return;
    const owner = randomUUID(),
      start = Date.now();
    const claimed = await this.update(
      key,
      '#s IN (:p,:q) OR (#s=:r AND leaseUntil<:t)',
      '#s=:r, leaseOwner=:o, leaseUntil=:until, attempts=attempts+:one',
      {
        ':p': 'pending',
        ':q': 'queued',
        ':r': 'processing',
        ':o': owner,
        ':t': start,
        ':until': start + 60000,
        ':one': 1,
      }
    );
    if (!claimed) throw Error('Job already claimed');
    const { bucket, s3 } = this.resources;
    const guard = '#s=:r AND leaseOwner=:o';
    const change = (set: string, values: Record<string, unknown>) =>
      this.update(key, guard, set + ' REMOVE leaseOwner,leaseUntil', {
        ':r': 'processing',
        ':o': owner,
        ...values,
      });
    try {
      const obj = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: objectKey(key) }));
      if (obj.ContentLength !== job.input.size) {
        obj.Body?.transformToWebStream().cancel();
        throw new JobError(422, 'Upload size mismatch');
      }
      const bytes = await obj.Body!.transformToByteArray();
      if (createHash('sha256').update(bytes).digest('hex') !== job.input.sha256)
        throw new JobError(422, 'Upload checksum mismatch');
      let image;
      try {
        const input = sharp(bytes, { limitInputPixels: 16000000, failOn: 'warning' });
        const meta = await input.metadata();
        if (!['jpeg', 'png', 'webp'].includes(meta.format ?? '')) throw Error('format');
        image = await input
          .rotate()
          .resize({ width: 320, height: 320, fit: 'inside', withoutEnlargement: true })
          .png()
          .toBuffer({ resolveWithObject: true });
      } catch {
        throw new JobError(422, 'Invalid or oversized image');
      }
      // A lease can expire between write and commit. Every attempt derives the same immutable output.
      try {
        await s3.send(
          new PutObjectCommand({
            Bucket: bucket,
            Key: objectKey(key, true),
            Body: image.data,
            ContentType: 'image/png',
            IfNoneMatch: '*',
          })
        );
      } catch (e) {
        if ((e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode !== 412)
          throw e;
      }
      const durationMs = Date.now() - start;
      if (
        await change('#s=:done, durationMs=:ms,outputBytes=:bytes,widthPx=:w,heightPx=:h', {
          ':done': 'completed',
          ':ms': durationMs,
          ':bytes': image.data.length,
          ':w': image.info.width,
          ':h': image.info.height,
        })
      ) {
        console.log(
          JSON.stringify({
            _aws: {
              Timestamp: Date.now(),
              CloudWatchMetrics: [
                {
                  Namespace: 'CloudDeployPro/Jobs',
                  Dimensions: [[]],
                  Metrics: [
                    { Name: 'Completed', Unit: 'Count' },
                    { Name: 'Duration', Unit: 'Milliseconds' },
                  ],
                },
              ],
            },
            Completed: 1,
            Duration: durationMs,
            jobId: key.id,
          })
        );
      }
    } catch (e) {
      if (e instanceof JobError) {
        await change('#s=:end,failureReason=:msg', { ':end': 'failed', ':msg': e.message });
        return;
      }
      await change('#s=:q', { ':q': 'queued' });
      throw e;
    }
  }
  async deadLetter(key: JobKey) {
    const item = await this.get(key);
    if (!item || ['completed', 'failed', 'dead_letter'].includes(item.status)) return;
    const changed = await this.update(
      key,
      '#s IN (:p,:q) OR (#s=:r AND leaseUntil<:t)',
      '#s=:dead, failureReason=:msg',
      {
        ':p': 'pending',
        ':q': 'queued',
        ':r': 'processing',
        ':t': Date.now(),
        ':dead': 'dead_letter',
        ':msg': 'Retry budget exhausted',
      }
    );
    if (!changed) throw Error('Lease still active');
  }
}
export const messageKey = z
  .object({ projectId: z.string().uuid(), id: z.string().uuid() })
  .strict();
export async function handleBatch(
  records: { messageId: string; body: string }[],
  process: (key: JobKey) => Promise<void>
) {
  const failed = await Promise.all(
    records.map(async (r) => {
      try {
        await process(messageKey.parse(JSON.parse(r.body)));
        return null;
      } catch (e) {
        console.warn('Job delivery failed', r.messageId, (e as Error).name);
        return { itemIdentifier: r.messageId };
      }
    })
  );
  return { batchItemFailures: failed.filter((x) => x !== null) };
}
