import { describe, expect, test } from 'bun:test'
import { AWSSecrets } from '@pikku/lambda/secrets'
import { createLambdaSecrets } from './secrets.js'

const config = { awsRegion: 'us-east-1' } as any

describe('createLambdaSecrets', () => {
  test('uses AWS Secrets Manager when deployed', () => {
    expect(createLambdaSecrets(config, {})).toBeInstanceOf(AWSSecrets)
  })

  test('leaves secrets to the runtime default under serverless offline', () => {
    expect(createLambdaSecrets(config, { IS_OFFLINE: 'true' })).toBeUndefined()
  })
})
