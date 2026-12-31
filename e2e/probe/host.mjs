import * as errors from './packages/functions/.pikku/error/index.ts'
import { probeError } from './errors.mjs'
// These declarations are normally consumed by code generation. Check their
// runtime modules too, without adding test imports to the application.
import { tables } from './db/tables.ts'
import './packages/functions/src/definitions/probe.keypair.ts'
import './packages/functions/src/definitions/probe.credential.ts'
import './packages/functions/src/definitions/virtual-users.ts'
import './packages/functions/src/wirings/agency.webhooks.ts'
import './packages/functions/src/wirings/telemetry.graph.ts'
import {
  hasScopes,
  VIRTUAL_USERS,
  VIRTUAL_USER_LIST,
} from './packages/functions/.pikku/scopes/index.ts'
import { WorkflowCancelledException } from './packages/functions/.pikku/workflow/index.ts'
import { LoggerAnalyticsService } from './packages/functions/.pikku/analytics/index.ts'
import { NOOP_TRACER } from '@pikku/core/trace'
import { AnalyticsSinkRegistry, fanOutAnalytics } from '@pikku/core/analytics'
import { enableTriggerSource } from '@pikku/core/trigger'
import {
  addGlobalPermission,
  pikkuAuth,
} from './packages/functions/.pikku/auth/index.ts'
import { createLocalKeyService, MemoryKeyStore } from '@pikku/core/keys'
import { LocalSecretService } from '@pikku/core/services'
import { createJoseKeyCrypto } from '@pikku/jose/keys'
import keyPairs from './packages/functions/.pikku/keypairs/pikku-keypairs-meta.gen.json' with { type: 'json' }
import credentials from './packages/functions/.pikku/credentials/pikku-credentials-meta.gen.json' with { type: 'json' }
import { JoseJWTService } from '@pikku/jose'
import {
  addGlobalMiddleware,
  authAPIKey,
  authBearer,
  authCookie,
  pikkuMiddleware,
  requireOrigin,
} from './packages/functions/.pikku/middleware/index.ts'
import { definePlugin } from '@pikku/core/addon'
import manifest from './packages/functions/src/screens.ts'
import { runCLICommand } from '@pikku/core/cli'
import { runScheduledTask } from '@pikku/core/scheduler'
import assert from 'node:assert/strict'

import {
  anonymousAnalyticsIdentity,
  composeAnalyticsIdentity,
  cookieAnalyticsIdentity,
  createAnalyticsSinks,
  mintCookie,
  randomDigits,
} from './packages/functions/.pikku/analytics/index.ts'

// Exercise the generated app API on the loopback server only. Consent belongs
// to the request, never to the event JSON the client submits.
const probeIdentity = composeAnalyticsIdentity(
  cookieAnalyticsIdentity({ consent: { analytics: 'probe_consent' } }),
  anonymousAnalyticsIdentity({ name: 'probe_aid', requires: ['analytics'] }),
  (wire, resolved) => {
    if (!resolved?.consent?.analytics) return
    const id = mintCookie(
      wire,
      'probe_vendor',
      {
        consent: resolved.consent,
        requires: ['analytics'],
        cookie: { path: '/', httpOnly: true, sameSite: 'lax' },
      },
      () => randomDigits(12)
    )
    if (id) return { vendorIds: { probe: id } }
  }
)

// This module is loaded only with --platform-services in the disposable test project.
export const serverLifecycle = {
  async beforeStart(singletonServices) {
    const operator = process.env.PROBE_OPERATOR
    assert(operator && operator.length >= 32)
    assert.equal(new URL(process.env.PROBE_URL).hostname, '127.0.0.1')
    singletonServices.analyticsIdentity = probeIdentity
    // Exercise a second, filtered destination alongside the existing SQL sink.
    // Forward trace identities only, never the visitor's cookies or event body.
    const audit = createAnalyticsSinks()
    assert(audit instanceof AnalyticsSinkRegistry)
    assert.deepEqual(VIRTUAL_USER_LIST, Object.values(VIRTUAL_USERS))
    assert.equal(VIRTUAL_USER_LIST.length, 4)
    assert.equal(new WorkflowCancelledException('probe').runId, 'probe')
    NOOP_TRACER.startSpan('probe').end()
    // Send only test event names through the debug sink.
    audit.add(
      new LoggerAnalyticsService({
        debug(message) {
          assert.equal(message, 'analytics: page_viewed')
        },
      }),
      { page_viewed: true }
    )
    audit.add(
      {
        async write(records) {
          for (const record of records) {
            singletonServices.logger.info(
              'probe-analytics ' + record.name + ' ' + record.traceId
            )
          }
        },
      },
      { page_viewed: true }
    )
    singletonServices.analyticsSinks.add(
      fanOutAnalytics(audit, {
        write: async () => assert.fail('Missing analytics audit sink'),
      }),
      { page_viewed: true, signed_up: true }
    )
    const jwt = new JoseJWTService(async () => [
      { id: 'probe', value: process.env.PROBE_SESSION_KEY },
    ])
    await jwt.init()
    const cookie = authCookie({
      name: 'probe_session',
      options: { path: '/' },
      expiresIn: { value: 5, unit: 'minute' },
    })
    const key = authAPIKey({ source: 'header' })
    const origin = requireOrigin()
    addGlobalPermission([
      pikkuAuth({
        skipWithoutSession: true,
        func: async (_services, session) => session.userId !== 'probe-disabled',
      }),
    ])
    assert(tables.customer.columns.customerId.primaryKey)
    const scopes = [
      'virtualUser:read',
      'virtualUser:run',
      'virtualUser:schedule',
      'probe:catalogue:read',
    ]
    assert(hasScopes(['virtualUser:run'], scopes))
    assert(!hasScopes(['probe:catalogue:write'], scopes))
    const bearer = authBearer({
      token: {
        value: operator,
        userSession: {
          userId: 'probe-operator',
          scopes,
        },
      },
    })
    addGlobalMiddleware([
      pikkuMiddleware(async (services, wire, next) => {
        const request = wire.http?.request
        if (!request) return next()
        if (request.path() === '/probe/echo')
          probeError(errors, request.header('x-probe-error'))
        if (request.header('authorization')) return bearer(services, wire, next)
        if (request.path() !== '/probe/echo') return next()
        const local = { ...services, jwt }
        if (wire.http.request.cookie('probe_session'))
          return origin(local, wire, () => cookie(local, wire, next))
        return key(local, wire, next)
      }),
    ])
    await enableTriggerSource({
      name: 'bank',
      baseUrl: process.env.PROBE_URL,
      labelPrefix: 'probe',
      singletonServices,
    })
    await singletonServices.credentialService.set(
      'resendWebhookSecret',
      process.env.PROBE_HOOK_SECRET
    )
    await enableTriggerSource({
      name: 'resend',
      baseUrl: process.env.PROBE_URL,
      labelPrefix: 'probe',
      singletonServices,
    })
    assert.equal(definePlugin(manifest), manifest)
    assert.equal(manifest.arrangedScreens.delivery.source, 'probeProjectHealth')
    assert.equal(
      manifest.triggerSources.bank.setup[0].secret,
      'BANK_WEBHOOK_SECRET'
    )
    const marker = 'cli-echo'
    const result = await runCLICommand({
      program: 'probe',
      commandPath: ['echo'],
      data: { marker },
      singletonServices,
    })
    assert.equal(result.marker, marker)
    const directory = await runCLICommand({
      program: 'directory',
      commandPath: ['team', 'roles'],
      session: { userId: 'probe-operator' },
      data: {},
      singletonServices,
    })
    assert.deepEqual(directory.roles, ['partner', 'designer', 'bookkeeper'])
    const keys = await createLocalKeyService({
      definitions: keyPairs,
      crypto: createJoseKeyCrypto(),
      store: new MemoryKeyStore(),
      secrets: new LocalSecretService(),
      allowEphemeralSecretCustody: true,
    })
    await keys.generate('probe-receipt')
    const options = { domain: 'probe-receipt-v1' }
    const { kid, signature } = await keys.sign(
      'probe-receipt',
      result.marker,
      options
    )
    assert(
      await keys.verify('probe-receipt', marker, signature, { ...options, kid })
    )
    assert.equal(
      await keys.verify('probe-receipt', marker + 'x', signature, {
        ...options,
        kid,
      }),
      false
    )
    const { credentialService } = singletonServices
    const name = credentials.probeRelay.name
    assert.equal(credentials.probeRelay.type, 'wire')
    const operatorId = 'probe-operator'
    const apiKey = crypto.randomUUID()
    await credentialService.set(name, { apiKey }, operatorId)
    assert((await credentialService.get(name, operatorId))?.apiKey === apiKey)
    assert.equal(await credentialService.has(name, 'other-operator'), false)
    await credentialService.delete(name, operatorId)
    assert.equal(await credentialService.has(name, operatorId), false)
  },
  async afterStart() {
    for (const name of [
      'heartbeat',
      'tidyDraftInvoices',
      'weeklyDigest',
      'chaseOverdueTasks',
    ]) {
      try {
        await runScheduledTask({ name })
      } catch (error) {
        // The agency simulates its reminder provider going offline every other minute.
        if (
          name !== 'chaseOverdueTasks' ||
          !String(error).includes('odd minute')
        )
          throw error
      }
    }
  },
}
