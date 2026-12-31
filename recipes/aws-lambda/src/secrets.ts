import { AWSSecrets } from '@pikku/lambda/secrets'
import type { AWSConfig } from '@pikku/lambda/secrets'
import type { SecretService } from '@pikku/core/services'

/**
 * The secrets the lambda hands `pikkuServices`: AWS Secrets Manager when
 * deployed. Under `serverless offline` (`IS_OFFLINE`) there is no Secrets
 * Manager to reach, so none is passed and the runtime's default reads secrets
 * from the environment, which serverless.yml fills in.
 */
export const createLambdaSecrets = (
  config: AWSConfig,
  env: Record<string, string | undefined> = process.env
): SecretService | undefined =>
  env.IS_OFFLINE ? undefined : new AWSSecrets(config)
