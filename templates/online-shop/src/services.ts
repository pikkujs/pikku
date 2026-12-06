import {
  IncomingWebhookService,
  JsonConsoleLogger,
  LocalEmailService,
  LocalSecretService,
  LocalVariablesService,
  NoopAuditService,
  createInvocationAudit,
} from '@pikku/core/services'
import { createAuditedKysely } from '@pikku/kysely'
import { pikkuServices, pikkuWireServices } from '#pikku/setup'
import { TypedSecretService } from '../.pikku/secrets/pikku-secrets.gen.js'
import { TypedVariablesService } from '../.pikku/variables/pikku-variables.gen.js'
import { CFWorkerSchemaService } from '@pikku/schema-cfworker'
import { shopAnalyticsIdentity } from './analytics/identity.js'
import type { Kysely } from 'kysely'
import { reloadingRender } from './lib/built-emails.js'
import { GeneratedTemplateEmailService } from './lib/email-service.js'
import type { DB } from '#pikku/db/schema.gen.js'

// A runtime that only logs (`pikku dev`) re-reads the built emails when the watch build rewrote them, so an edit shows
// on the next send without a restart. Anything else, a deployed stage included, renders the static import.
const emailRenderer = (injected: unknown) =>
  injected instanceof LocalEmailService ? reloadingRender() : undefined

// @snippet start shopServices
export const createSingletonServices = pikkuServices(
  async (config, existingServices) => {
    const variables =
      existingServices?.variables ??
      new TypedVariablesService(new LocalVariablesService())
    const secrets =
      existingServices?.secrets ??
      new TypedSecretService(new LocalSecretService(variables))
    const logger = existingServices?.logger ?? new JsonConsoleLogger()
    const schema = existingServices?.schema ?? new CFWorkerSchemaService(logger)
    // What a runtime injects is the transport: `pikku dev` passes one that only
    // logs. This service renders the templates and hands it the result.
    const emailService = new GeneratedTemplateEmailService({
      delegate: existingServices?.emailService ?? new LocalEmailService(),
      render: await emailRenderer(existingServices?.emailService),
    })
    // The durable audit sink. In a deployed stage cloud injects the platform's
    // audit service; locally it falls back to a no-op so nothing is persisted.
    const audit = existingServices?.audit ?? new NoopAuditService()
    // kysely is injected by pikku dev (node:sqlite) or the CF Worker workflow (libsql).
    // The template never constructs its own dialect — dialects are cloud/runtime
    // concerns — so it must always be provided by the runtime.
    if (!existingServices?.kysely) {
      throw new Error(
        'kysely service was not injected by the runtime (pikku dev / cloud)'
      )
    }
    const kysely: Kysely<DB> = existingServices.kysely

    // Per-user credential store (wire.getCredential) — needed by addons imported
    // with --auth per-user/delegated. A deployed stage injects it: credentials are
    // sealed to the stage, and only its secrets Worker holds the key. There is no
    // fallback because there is no key to fall back to — the template used to
    // build a `KyselyCredentialService` from a `CREDENTIALS_KEY` secret, which was
    // the stage's own KEK handed to every unit. Outside a stage the app runs fine
    // and credential-using addon calls fail with a clear error from the addon's
    // wire services; wire your own `credentialService` here if you need one.
    const credentialService = existingServices?.credentialService

    return {
      ...(existingServices ?? {}),
      config,
      workflowService: existingServices?.workflowService,
      workflowRunService: existingServices?.workflowRunService,
      variables,
      secrets,
      schema,
      logger,
      emailService,
      audit,
      kysely,
      analyticsIdentity: shopAnalyticsIdentity,
      // Constructed once here rather than read per call: the payment provider's
      // credentials belong to service construction, and functions cannot reach
      // `secrets` at all (every function-facing services type is bounded by
      // SecretlessServices).
      ...(credentialService ? { credentialService } : {}),
      // Webhook sources queue what they receive, so they need the runtime's queue.
      ...(existingServices?.queueService &&
      !existingServices.incomingWebhookService
        ? {
            incomingWebhookService: new IncomingWebhookService(
              existingServices.queueService
            ),
          }
        : {}),
    }
  }
)
// @snippet end shopServices

// @snippet start shopWireServices
export const createWireServices = pikkuWireServices(
  async (singletonServices, wire) => {
    if (!singletonServices.audit) {
      return {}
    }
    const auditLog = createInvocationAudit(singletonServices.audit, wire)
    // auditLog is ALWAYS injected, but `auditLog.write(...)` only PERSISTS when this
    // function set `audit: true` — createInvocationAudit gates on wire.audit, so
    // without it write() is a warn-only no-op (see @pikku/core audit-service.ts).
    // `auditLog.config` is set ONLY when audit: true is on, and when it is, ALSO wrap
    // kysely so every query is captured and the runner flushes the buffer on close.
    // Without audit: true, leave the plain kysely untouched — no per-query overhead.
    if (!auditLog.config) {
      return { auditLog }
    }
    return {
      auditLog,
      kysely: createAuditedKysely(singletonServices.kysely, {
        audit: auditLog,
      }),
    }
  }
)
// @snippet end shopWireServices
