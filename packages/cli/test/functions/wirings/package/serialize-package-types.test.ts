import { test, describe } from 'node:test'
import * as assert from 'assert'
import {
  serializeAnalyticsDefinitionTypes,
  serializeKeyPairDefinitionTypes,
  serializeScopeDefinitionTypes,
  serializeSecretDefinitionTypes,
  serializeVariableDefinitionTypes,
} from '../../../../src/functions/wirings/package/serialize-package-types.js'

/**
 * Each definer is generated into the project's own `.pikku` so an app reaches
 * it through `#pikku/<leaf>` rather than naming `@pikku/core` for something the
 * generator already puts in front of it.
 */
describe('definition types', () => {
  test('the secrets leaf carries defineSecret', () => {
    assert.match(
      serializeSecretDefinitionTypes(),
      /export \{ defineSecret \} from '@pikku\/core\/secret'/
    )
  })

  test('the keypairs leaf carries defineKeyPair', () => {
    assert.match(
      serializeKeyPairDefinitionTypes(),
      /export \{ defineKeyPair \} from '@pikku\/core\/keypair'/
    )
  })

  test('the variables leaf carries defineVariable', () => {
    assert.match(
      serializeVariableDefinitionTypes(),
      /export \{ defineVariable \} from '@pikku\/core\/variable'/
    )
  })

  test('the scopes leaf exports the scope, system role and service account definitions', () => {
    const scopes = serializeScopeDefinitionTypes()
    assert.match(
      scopes,
      /export \{ defineScope, declareScopes, hasScopes \} from '@pikku\/core\/scope'/
    )
    assert.match(
      scopes,
      /export \{ defineSystemRole, defineServiceAccount \} from '@pikku\/core\/role'/
    )
  })

  test('the scopes leaf carries hasScopes and declareScopes', () => {
    const scopes = serializeScopeDefinitionTypes()
    assert.match(
      scopes,
      /export \{ defineScope, declareScopes, hasScopes \} from '@pikku\/core\/scope'/
    )
  })

  test('the scopes leaf carries the flag surface an app names', () => {
    const scopes = serializeScopeDefinitionTypes()
    assert.match(
      scopes,
      /export \{ defineFeatureFlags \} from '@pikku\/core\/flag'/
    )
    assert.match(
      scopes,
      /export type \{ DeclaredFlag \} from '@pikku\/core\/flag'/
    )
  })

  test('the analytics leaf carries defineAnalyticsEvents', () => {
    assert.match(
      serializeAnalyticsDefinitionTypes(),
      /export \{\s*defineAnalyticsEvents,/
    )
  })

  /**
   * Declaring events is half of what a project does with analytics; the other
   * half is writing the sink they go to, which means naming `AnalyticsService`
   * and the record it is handed. Both halves come through the same door.
   */
  test('the analytics leaf carries the sink surface', () => {
    const analytics = serializeAnalyticsDefinitionTypes()
    for (const name of [
      'AnalyticsService',
      'AnalyticsRecord',
      'AnalyticsIdentity',
      'AnalyticsClientContext',
      'AnalyticsLog',
      'AnalyticsEventSink',
      'AnalyticsSinkRegistry',
      'LoggerAnalyticsService',
      'createAnalyticsSinks',
    ]) {
      assert.ok(
        analytics.includes(name),
        `${name} is not reachable through #pikku/analytics`
      )
    }
  })

  test('the analytics leaf leaves out what only the framework calls', () => {
    assert.doesNotMatch(
      serializeAnalyticsDefinitionTypes(),
      /flattenAnalyticsEvent/
    )
  })
})
