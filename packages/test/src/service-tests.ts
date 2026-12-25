import type { ChannelStore, EventHubStore } from '@pikku/core/channel'
import type {
  PikkuWorkflowService,
  WorkflowRunService,
} from '@pikku/core/workflow'
import type {
  DeploymentService,
  AgentStorageService,
  AgentRunStateService,
  SecretService,
  CredentialService,
  SessionStore,
  LeaseService,
  RateLimitService,
} from '@pikku/core/services'
import type { TimeSeriesService } from '@pikku/core/time-series'
import type { CacheService } from '@pikku/core/cache'
import type { AgentRunService } from '@pikku/core/agent'
import type {
  KeyStoreHarness,
  KeyStoreTestOptions,
} from './service-tests/key-store-tests.js'
import type { CacheServiceTestOptions } from './service-tests/cache-service-tests.js'
import type { TemporalGraphServiceFactory } from './service-tests/temporal-graph-tests.js'
import type { WorkflowFencingHarness } from './service-tests/workflow-fencing-tests.js'
import type { WorkflowSummaryHarness } from './service-tests/workflow-summary-tests.js'

/**
 * Input to {@link defineServiceTests}: a backend `name` for the suite titles and a
 * factory per service the backend implements. Only the services supplied are tested.
 */
export interface ServiceTestConfig {
  name: string
  services: {
    channelStore?: () => Promise<ChannelStore>
    eventHubStore?: () => Promise<EventHubStore<Record<string, any>>>
    workflowService?: () => Promise<PikkuWorkflowService>
    workflowRunService?: () => Promise<WorkflowRunService>
    /** A workflow service and the run service over the same store, for the summary, clear and storage counters. */
    workflowSummary?: () => Promise<WorkflowSummaryHarness>
    deploymentService?: () => Promise<
      DeploymentService & { stop(): Promise<void> }
    >
    agentStorageService?: () => Promise<
      AgentStorageService & AgentRunStateService
    >
    agentRunService?: () => Promise<AgentRunService>
    secretService?: (config: {
      key: string
      keyVersion?: number
      previousKey?: string
    }) => Promise<SecretService & { rotateKEK?(): Promise<number> }>
    credentialService?: (config: {
      key: string
      keyVersion?: number
      previousKey?: string
    }) => Promise<CredentialService & { rotateKEK?(): Promise<number> }>
    sessionStore?: () => Promise<SessionStore>
    leaseService?: () => Promise<LeaseService>
    /** A key ledger: each call returns one empty, isolated ledger (see {@link KeyStoreHarness}). */
    keyStore?: () => Promise<KeyStoreHarness>
    keyStoreOptions?: KeyStoreTestOptions
    rateLimitService?: () => Promise<RateLimitService>
    timeSeriesService?: () => Promise<TimeSeriesService>
    cacheService?: (now: () => number) => Promise<CacheService>
    cacheServiceOptions?: CacheServiceTestOptions
    /** A workflow service that fences each step write to the claim that made it. */
    workflowFencing?: () => Promise<WorkflowFencingHarness>
    /** A workflow service to run saga compensation and graph `recover` against, driven through a queue. */
    workflowCompensationQueued?: () => Promise<PikkuWorkflowService>
    workflowCompensationQueuedOptions?: QueuedCompensationOptions
    /** A graph service whose `temporal` store starts empty and reads the given clock. */
    temporalGraphService?: TemporalGraphServiceFactory
  }
}

import { defineChannelStoreTests } from './service-tests/channel-store-tests.js'
import { defineEventHubStoreTests } from './service-tests/event-hub-store-tests.js'
import { defineWorkflowServiceTests } from './service-tests/workflow-service-tests.js'
import { defineWorkflowRunServiceTests } from './service-tests/workflow-run-service-tests.js'
import { defineWorkflowSummaryTests } from './service-tests/workflow-summary-tests.js'
import { defineAiStorageServiceTests } from './service-tests/agent-storage-service-tests.js'
import { defineDeploymentServiceTests } from './service-tests/deployment-service-tests.js'
import { defineSecretServiceTests } from './service-tests/secret-service-tests.js'
import { defineCredentialServiceTests } from './service-tests/credential-service-tests.js'
import { defineAgentRunServiceTests } from './service-tests/agent-run-service-tests.js'
import { defineSessionStoreTests } from './service-tests/session-store-tests.js'
import { defineLeaseServiceTests } from './service-tests/lease-service-tests.js'
import { defineKeyStoreTests } from './service-tests/key-store-tests.js'
import { defineCacheServiceTests } from './service-tests/cache-service-tests.js'
import { defineRateLimitServiceTests } from './service-tests/rate-limit-service-tests.js'
import { defineTimeSeriesServiceTests } from './service-tests/time-series-service-tests.js'
import { defineWorkflowFencingTests } from './service-tests/workflow-fencing-tests.js'
import { defineWorkflowLostInlineStepTests } from './service-tests/workflow-lost-inline-step-tests.js'
import { defineTemporalGraphServiceTests } from './service-tests/temporal-graph-tests.js'
import {
  defineWorkflowCompensationQueuedTests,
  type QueuedCompensationOptions,
} from './service-tests/workflow-compensation-queued-tests.js'

/**
 * The shared conformance suite every storage backend runs.
 *
 * One module per service so a backend author can read the contract for the one
 * they implement; this dispatches to whichever the caller supplied.
 */
export function defineServiceTests(config: ServiceTestConfig): void {
  const { name, services } = config

  if (services.channelStore) {
    defineChannelStoreTests(name, services.channelStore)
  }
  if (services.eventHubStore) {
    defineEventHubStoreTests(name, services.eventHubStore)
  }
  if (services.workflowService) {
    defineWorkflowServiceTests(name, services.workflowService)
  }
  if (services.workflowCompensationQueued) {
    defineWorkflowCompensationQueuedTests(
      name,
      services.workflowCompensationQueued,
      services.workflowCompensationQueuedOptions
    )
  }
  if (services.workflowCompensationQueued) {
    defineWorkflowLostInlineStepTests(
      name,
      services.workflowCompensationQueued,
      {
        stepLeases: services.workflowCompensationQueuedOptions?.stepLeases,
      }
    )
  }
  if (services.workflowRunService) {
    defineWorkflowRunServiceTests(name, services.workflowRunService)
  }
  if (services.workflowSummary) {
    defineWorkflowSummaryTests(name, services.workflowSummary)
  }
  if (services.agentStorageService) {
    defineAiStorageServiceTests(name, services.agentStorageService)
  }
  if (services.deploymentService) {
    defineDeploymentServiceTests(name, services.deploymentService)
  }
  if (services.secretService) {
    defineSecretServiceTests(name, services.secretService)
  }
  if (services.credentialService) {
    defineCredentialServiceTests(name, services.credentialService)
  }
  if (services.agentRunService) {
    defineAgentRunServiceTests(
      name,
      services.agentRunService,
      services.agentStorageService
    )
  }
  if (services.sessionStore) {
    defineSessionStoreTests(name, services.sessionStore)
  }
  if (services.leaseService) {
    defineLeaseServiceTests(name, services.leaseService)
  }
  if (services.keyStore) {
    defineKeyStoreTests(name, services.keyStore, services.keyStoreOptions)
  }
  if (services.timeSeriesService) {
    defineTimeSeriesServiceTests(name, services.timeSeriesService)
  }

  if (services.rateLimitService) {
    defineRateLimitServiceTests(name, services.rateLimitService)
  }
  if (services.cacheService) {
    defineCacheServiceTests(
      name,
      services.cacheService,
      services.cacheServiceOptions
    )
  }
  if (services.workflowFencing) {
    defineWorkflowFencingTests(name, services.workflowFencing)
  }
  if (services.temporalGraphService) {
    defineTemporalGraphServiceTests(name, services.temporalGraphService)
  }
}
