import { CreateBucketCommand, PutBucketCorsCommand } from '@aws-sdk/client-s3';
import { CreateTableCommand, DescribeTableCommand } from '@aws-sdk/client-dynamodb';
import {
  CreateQueueCommand,
  GetQueueAttributesCommand,
  ReceiveMessageCommand,
  DeleteMessageCommand,
  ChangeMessageVisibilityCommand,
} from '@aws-sdk/client-sqs';
import { setTimeout as delay } from 'node:timers/promises';
import { clients, ThumbnailJobs, handleBatch } from './index.js';

// This entry point is exclusively for Moto on the private Compose network.
if (
  [process.env.S3_ENDPOINT, process.env.DDB_ENDPOINT, process.env.SQS_ENDPOINT].some(
    (x) => x !== 'http://emulator:5000'
  )
)
  throw Error('Local bootstrap requires the Compose emulator');
const r = clients(),
  jobs = new ThumbnailJobs(r);
async function bootstrap() {
  try {
    await r.s3.send(new CreateBucketCommand({ Bucket: r.bucket }));
  } catch (e) {
    if ((e as Error).name !== 'BucketAlreadyOwnedByYou') throw e;
  }
  await r.s3.send(
    new PutBucketCorsCommand({
      Bucket: r.bucket,
      CORSConfiguration: {
        CORSRules: [
          { AllowedMethods: ['GET', 'POST', 'HEAD'], AllowedOrigins: ['*'], AllowedHeaders: ['*'] },
        ],
      },
    })
  );
  try {
    await r.ddb.send(new DescribeTableCommand({ TableName: r.table }));
  } catch (e) {
    if ((e as Error).name !== 'ResourceNotFoundException') throw e;
    await r.ddb.send(
      new CreateTableCommand({
        TableName: r.table,
        BillingMode: 'PAY_PER_REQUEST',
        AttributeDefinitions: ['projectId', 'id', 'status', 'createdAt'].map((AttributeName) => ({
          AttributeName,
          AttributeType: 'S',
        })),
        KeySchema: [
          { AttributeName: 'projectId', KeyType: 'HASH' },
          { AttributeName: 'id', KeyType: 'RANGE' },
        ],
        GlobalSecondaryIndexes: [
          {
            IndexName: 'byStatus',
            KeySchema: [
              { AttributeName: 'status', KeyType: 'HASH' },
              { AttributeName: 'createdAt', KeyType: 'RANGE' },
            ],
            Projection: { ProjectionType: 'KEYS_ONLY' },
          },
        ],
      })
    );
  }
  const dead = (await r.sqs.send(new CreateQueueCommand({ QueueName: 'thumbnail-dead' })))
    .QueueUrl!;
  const arn = (
    await r.sqs.send(
      new GetQueueAttributesCommand({ QueueUrl: dead, AttributeNames: ['QueueArn'] })
    )
  ).Attributes!.QueueArn!;
  await r.sqs.send(
    new CreateQueueCommand({
      QueueName: 'thumbnail',
      Attributes: {
        VisibilityTimeout: '90',
        RedrivePolicy: JSON.stringify({ deadLetterTargetArn: arn, maxReceiveCount: '4' }),
      },
    })
  );
  return dead;
}
async function consume(url: string, dead: boolean) {
  while (true) {
    try {
      const { Messages = [] } = await r.sqs.send(
        new ReceiveMessageCommand({ QueueUrl: url, WaitTimeSeconds: 2, MaxNumberOfMessages: 2 })
      );
      const batch = await handleBatch(
        Messages.map((m) => ({ body: m.Body!, messageId: m.MessageId! })),
        (k) => (dead ? jobs.deadLetter(k) : jobs.process(k))
      );
      for (const message of Messages) {
        if (batch.batchItemFailures.some((f) => f.itemIdentifier === message.MessageId))
          await r.sqs.send(
            new ChangeMessageVisibilityCommand({
              QueueUrl: url,
              ReceiptHandle: message.ReceiptHandle,
              VisibilityTimeout: 65,
            })
          );
        else
          await r.sqs.send(
            new DeleteMessageCommand({ QueueUrl: url, ReceiptHandle: message.ReceiptHandle })
          );
      }
    } catch (e) {
      console.error('Queue poll failed', (e as Error).name);
      await delay(2000);
    }
  }
}
const dead = await bootstrap();
console.log('Local thumbnail resources ready');
async function reconcile() {
  while (true) {
    try {
      await jobs.recover();
    } catch (e) {
      console.error('Dispatch retry', (e as Error).name);
    }
    await delay(1000);
  }
}
await Promise.all([consume(r.queue, false), consume(dead, true), reconcile()]);
