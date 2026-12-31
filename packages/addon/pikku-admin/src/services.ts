import { pikkuAddonServices } from '#pikku/addon/setup'
import { SecretAdminService } from './services/secret-admin.service.js'

/**
 * Forwarded, never constructed. Every one of them is the application's choice:
 * an addon that made its own `audit` sink would read a trail nobody writes to,
 * and its own `scopeService` would grant roles nothing checks.
 *
 * Nothing here touches a filesystem or a project root, which is what lets this
 * addon be wired into a deployed serverless unit.
 */
export const createSingletonServices = pikkuAddonServices(
  async (
    _config,
    {
      secrets,
      variables,
      metaService,
      scopeService,
      credentialService,
      audit,
      auth,
      featureFlags,
      triggerSourceStore,
      schedulerService,
      queueService,
      incomingWebhookService,
      workflowRunService,
      agentRunService,
      agentRunState,
      webhookService,
      virtualUserRunStore,
      virtualUserScheduleStore,
      agentRunner,
      content,
      // Naming a service here makes every app that wires this addon supply it.
      // knowledge: decisions/time-series-are-read-only-if-the-app-has-a-store.md
      ...ifPresent
    }
  ) => ({
    secretAdminService: new SecretAdminService(secrets),
    variables,
    metaService,
    scopeService,
    credentialService,
    audit,
    auth,
    featureFlags,
    triggerSourceStore,
    schedulerService,
    queueService,
    incomingWebhookService,
    workflowRunService,
    agentRunService,
    agentRunState,
    webhookService,
    virtualUserRunStore,
    virtualUserScheduleStore,
    // What a virtual user thinks with, for runVirtualUser.
    agentRunner,
    content,
    timeSeries: ifPresent.timeSeries,
    graph: ifPresent.graph,
    rateLimitService: ifPresent.rateLimitService,
  })
)
