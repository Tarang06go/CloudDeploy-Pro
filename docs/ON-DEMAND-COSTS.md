# Kavyr operating costs

The public portfolio and the Sydney workload have independent lifetimes. The figures below are gross USD estimates, before tax, allowances and credits. Check the account's current plan and eligible products before starting a session.

| Operating state | Estimate | What drives it |
| --- | ---: | --- |
| Public interface only | $0 AWS/month | GitHub Pages in the public repository and standard GitHub-hosted runners, within GitHub’s hosting and storage limits. |
| Optional AWS controller, workload released | About $0.14 per 30-day month in the example below | Scheduled reconciliation, Lambda, a DynamoDB lease, retained artifact and CloudWatch logs. Assumes zero visitors. |
| Two-hour Sydney demonstration | About $0.14 incremental in the example below | About $0.11 for workloads, plus authenticated control traffic and two new monthly active users. Idle management accrues separately. |
| Paused for a full month | About $1.92 for the root disk alone | 20 GiB of gp3 at $0.096/GiB-month. Retained S3 objects, snapshots, custom metrics, log storage and any processing still enabled may add usage. The template uses an automatically assigned public address. An independently allocated Elastic IP continues to accrue charges until released. |
| Released | $0 ongoing workload usage once deletion is verified | Check workload EC2, EBS, IP addresses, queues, Lambda triggers, tables, log groups and dedicated buckets or objects. Retaining the optional controller and its artifact adds the monthly management costs above. |

The active-session estimate uses the [Sydney rehearsal assumptions](AWS.md#two-hour-sydney-cost-model-usd-before-credits-and-tax), a 730-hour storage month, 200 thumbnail invocations, 100 GB-seconds, and 0.05 GB of log ingestion. The ZIP worker uses a private S3 deployment artifact. Internet downloads, longer sessions, retries or a different ingress service change this estimate. Budget notifications monitor account usage and may arrive after charges accrue. [Sydney pricing catalog](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonEC2/current/ap-southeast-2/index.csv) · [IPv4 pricing](https://aws.amazon.com/vpc/pricing/) · [Budget notification pricing](https://aws.amazon.com/aws-cost-management/aws-budgets/pricing/)

GitHub Pages supports a public educational portfolio subject to published limits. Cognito handles login and PKCE, an HTTPS HTTP API authenticates requests, and a Lambda controller uses a DynamoDB lease. The controller's CloudFormation service role limits what it can provision. The private S3 artifact and scheduled reconciliation can survive the workload. [Pages limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits) · [Actions billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions)

### Optional controller cost model

At one tick per minute, 30 days gives 43,200 ticks. Assuming 250 ms per tick on a 256 MiB x86 Lambda, compute and requests cost $0.05364. One strongly consistent read per tick for a lease under 4 KiB costs $0.00616. The model reserves $0.04320 for scheduled invocations at $1/million, $0.03350 for 0.05 GB of log ingestion and $0.00125 for a 0.05 GB Standard S3 deployment artifact. These are pre-allowance planning numbers. Metering differs between an EventBridge scheduled rule and EventBridge Scheduler. A different tick interval, function size, duration or log rate changes the result. [EventBridge pricing](https://aws.amazon.com/eventbridge/pricing/) · [Sydney Lambda catalog](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AWSLambda/current/ap-southeast-2/index.json) · [Sydney DynamoDB catalog](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonDynamoDB/current/ap-southeast-2/index.json)

For one active session, allow 1,000 small HTTP API calls ($0.00129), 1,000 additional 500 ms controller invocations ($0.00228), and 1,000 reads plus 200 single-unit writes ($0.00028). Two distinct Cognito Essentials users first active that month add $0.03000 before allowances. Lite with classic hosted UI has a lower per-user rate. Retained log storage, larger deployments, external transfer, failed retries and sustained visitor traffic can exceed this example. No private NAT gateway, provisioned concurrency, SMS or custom domain is included. [Sydney HTTP API catalog](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonApiGateway/current/ap-southeast-2/index.json) · [Sydney Cognito catalog](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonCognito/current/ap-southeast-2/index.json) · [CloudWatch](https://aws.amazon.com/cloudwatch/pricing/) · [S3](https://aws.amazon.com/s3/pricing/)

## Before authorizing usage

Use the named AWS CLI profile to confirm the current account and plan privately. The FREE plan expiry and the expiry of an individual promotional grant can differ. Billing → Credits lists each grant's coverage. Record a monthly management allowance and a separate gross allowance for a bounded session. Keep grant details and the billing recipient out of public status responses. [Free plan monitoring](https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/tracking-free-tier-usage.html)

```sh
aws sts get-caller-identity --profile clouddeploy-new --region ap-southeast-2
aws freetier get-account-plan-state --profile clouddeploy-new --region ap-southeast-2
```

On November 29, 2026, the authenticated Sydney preflight confirmed the FREE plan was active. API Gateway, Cognito and EventBridge list calls succeeded. With the requested region explicitly set to Sydney, the IAM simulator allowed the relevant service-create actions and CloudFormation stack creation. CloudFormation accepted all six templates in the installation path for validation. Actual creation and end-to-end checks still require a covered rehearsal.

The account's organization policy explicitly denied the Billing GetCredits request. The grant scope previously supplied for the workload omitted API Gateway, Cognito and EventBridge. Before installation, confirm the applicable products on an active grant with enough remaining credit for the management layer and rehearsal. Budget alerts can arrive after usage. [AWS grant details](https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/useconsolidatedbilling-credits.html)
