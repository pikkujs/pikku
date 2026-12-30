# AWS (`@pikku/addon-aws-s3`, `@pikku/lambda`)

## Contents

- [`S3Content` — ContentService](#s3content-contentservice)
- [`SQSQueueService` — QueueService](#sqsqueueservice-queueservice)
- [`AWSSecrets` — SecretService](#awssecrets-secretservice)

## `S3Content` — ContentService

```bash
bun add @pikku/addon-aws-s3
```

```typescript
import { S3Content } from '@pikku/addon-aws-s3/content'

const content = new S3Content(
  { bucketName: 'my-app', region: 'eu-west-2' },
  logger
)
```

Without code: `--platform-services @pikku/addon-aws-s3/platform-services`, with
`S3_BUCKET`, `S3_REGION` (or `AWS_REGION`) and, outside AWS, `S3_ENDPOINT`,
`S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY`. Without `S3_BUCKET` it does nothing.

Built by hand, it goes in the host's platform services module, not `pikkuServices` (building it
there is PKU726; see the skill's "Where a backend is constructed"). The add-on
does not have to be wired for this.

- `endpoint` points it at another S3-compatible store, with `forcePathStyle` on
  by default. `credentials` is optional: the SDK's provider chain supplies them.
- Private links are presigned S3 links, at most 7 days. Set
  `cloudFront: { keyPairId, privateKey, baseUrl? }` for longer ones. `signURL`
  only works with `cloudFront`.
- `uploadExpiresInSeconds` sets how long an upload link works, an hour by default.
- `publicBucketName` and `publicBaseUrl` say where public files live.

## `SQSQueueService` — QueueService

```typescript
import { SQSQueueService } from '@pikku/lambda'

const queue = new SQSQueueService({
  'send-email': 'https://sqs.us-east-1.amazonaws.com/123456789/send-email',
})
```

- A queue missing from the map is read from `SQS_QUEUE_URL_<SCREAMING_SNAKE_NAME>`,
  which `@pikku/deploy-serverless` sets.
  With neither, `add` throws.
- Region, credentials and endpoint come from the SDK's environment variables,
  `AWS_REGION` and `AWS_ENDPOINT_URL_SQS`.
- `options.delay` is in **milliseconds**. SQS waits at most 15 minutes, and a
  longer delay is **shortened to 15 minutes without an error**.
- Standard queues only: no FIFO, so no ordering guarantee.
- `getJob()` always **throws**.

Return it as `queueService` from the host's platform services module.

## `AWSSecrets` — SecretService

```typescript
import { AWSSecrets } from '@pikku/lambda/secrets'

const secrets = new AWSSecrets({ awsRegion: 'eu-west-2' })
```

`secrets` is a core key, so this goes in the platform services module
(`createPlatformServices` returns `{ secrets: new AWSSecrets(...) }`), and
`pikkuServices` reads `existingServices.secrets`.

`AWSConfig` has one field, `awsRegion` — there is no credentials option; the
SDK's default provider chain (instance role, env, profile) supplies those.

- `getSecret<T = string>(SecretId: string): Promise<SecretValue<T>>` — a JSON secret is parsed automatically, so pass a shape as `T` (a non-JSON value comes back as the raw string). The result is a branded `SecretValue`, not a bare value — reveal it where it is used rather than passing it through logs
- `getSecrets<T>(SecretIds: (keyof T & string)[]): Promise<Partial<T>>` — missing keys are omitted rather than thrown
- `hasSecret(SecretId: string): Promise<boolean>` — performs a full fetch
- `setSecret` / `deleteSecret` — **not implemented**; they throw
