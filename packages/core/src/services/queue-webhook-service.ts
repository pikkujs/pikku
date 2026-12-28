import { getSingletonServices } from '../pikku-state.js'
import { getDurationInMilliseconds } from '../time-utils.js'
import { safeFetch } from '../utils/safe-fetch.js'
import type { JobOptions, QueueService } from '../wirings/queue/queue.types.js'
import type { Logger } from './logger.js'
import {
  DEFAULT_WEBHOOK_RETRIES,
  DEFAULT_WEBHOOK_SIGNATURE_HEADER,
  PIKKU_OUTGOING_WEBHOOK_QUEUE_NAME,
  type SendWebhookInput,
  type SendWebhookResult,
  type WebhookJobData,
  WebhookService,
} from './webhook-service.js'

const MAX_CAPTURED_RESPONSE_BODY = 2_000

// knowledge: decisions/security/webhook-bodies-are-signed-before-they-are-enqueued.md
/**
 * A {@link WebhookService} that delivers through the `pikku-outgoing-webhooks`
 * queue, so a slow or failing receiver is retried by the queue rather than
 * holding up the caller.
 *
 * The body is signed before it is enqueued, with `input.secret` or else the
 * secret named by `config.webhook.secret`; if that secret resolves to nothing
 * the webhook is sent unsigned and an error is logged. Retries default to
 * `config.webhook.retries`, then {@link DEFAULT_WEBHOOK_RETRIES}.
 */
export class QueueWebhookService extends WebhookService {
  // knowledge: decisions/internals/webhook-service-collaborators-are-constructor-args-not-locator-lookups.md
  constructor(protected queueService: QueueService) {
    super()
  }

  public async send(input: SendWebhookInput): Promise<SendWebhookResult> {
    const { jobData, options } = await this.prepareDelivery(input)
    const jobId = await this.queueService.add(
      PIKKU_OUTGOING_WEBHOOK_QUEUE_NAME,
      jobData,
      options
    )
    return { jobId }
  }

  /**
   * `protected` so a store-backed subclass can persist a delivery row and attach
   * its `deliveryId` without re-implementing signing or the retry policy.
   */
  protected async prepareDelivery(
    input: SendWebhookInput
  ): Promise<{ jobData: WebhookJobData; options: JobOptions }> {
    const services = getSingletonServices()
    const webhookConfig = services.config?.webhook

    const body = JSON.stringify(input.data)
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(input.event ? { 'X-Pikku-Event': input.event } : {}),
      ...input.headers,
    }

    let secret = input.secret
    if (secret === undefined && webhookConfig?.secret) {
      // Naive read: caching is the secret service's concern, not ours.
      secret = (await services.secrets.getSecret(webhookConfig.secret)).reveal()
      if (!secret) {
        services.logger.error(
          `Webhook signing secret '${webhookConfig.secret}' (config.webhook.secret) resolved to nothing — outgoing webhooks will be sent UNSIGNED.`
        )
      }
    }
    if (secret) {
      const signatureHeader =
        webhookConfig?.signatureHeader ?? DEFAULT_WEBHOOK_SIGNATURE_HEADER
      headers[signatureHeader] = await this.sign(secret, body)
    }

    const jobData: WebhookJobData = {
      url: input.url,
      ...(input.event ? { event: input.event } : {}),
      body,
      headers,
    }

    return {
      jobData,
      options: {
        ...this.resolveJobOptions(input),
        ...(input.traceparent ? { traceparent: input.traceparent } : {}),
      },
    }
  }

  // knowledge: decisions/internals/queue-jobs-always-carry-an-explicit-attempts-count.md
  private resolveJobOptions(input: SendWebhookInput): JobOptions {
    const webhookConfig = getSingletonServices().config?.webhook
    const retries =
      input.retries ?? webhookConfig?.retries ?? DEFAULT_WEBHOOK_RETRIES
    const retryDelay = input.retryDelay ?? webhookConfig?.retryDelay
    const backoff =
      retryDelay !== undefined && retryDelay !== 'exponential'
        ? { type: 'fixed', delay: getDurationInMilliseconds(retryDelay) }
        : retries > 0 || retryDelay === 'exponential'
          ? 'exponential'
          : undefined
    return { attempts: retries + 1, ...(backoff ? { backoff } : {}) }
  }
}

// knowledge: decisions/internals/webhook-delivery-history-records-every-attempt-best-effort.md
/**
 * The queue worker that delivers one outgoing webhook. It POSTs through
 * `safeFetch`, so only hosts matching `config.webhook.allowedHosts` (when set)
 * are reached, private and internal hosts are refused unless listed in
 * `config.webhook.privateHosts`, and it times out after 30 seconds. Each attempt
 * is recorded when the service keeps delivery history. A failed history write
 * is logged and leaves the delivery outcome unchanged.
 *
 * @throws Error when the receiver does not answer with a 2xx status, so the
 * queue retries the job
 */
export async function pikkuWebhookWorkerFunc(
  services: { logger: Logger; webhookService?: WebhookService },
  { url, body, headers, deliveryId }: WebhookJobData
): Promise<void> {
  let statusCode: number | undefined
  let responseBody: string | undefined
  let error: string | undefined
  let delivered = false

  let allowedHosts: string[] | undefined
  let privateHosts: string[] | undefined
  try {
    const webhookConfig = getSingletonServices().config?.webhook
    allowedHosts = webhookConfig?.allowedHosts
    privateHosts = webhookConfig?.privateHosts
  } catch {
    // Uninitialised singletons (a bare worker invocation): fall back to the
    // default private-host block rather than failing the delivery.
  }

  try {
    const response = await safeFetch(
      url,
      {
        method: 'POST',
        headers,
        body,
        signal: AbortSignal.timeout(30_000),
      },
      { allowedHosts, privateHosts }
    )
    statusCode = response.status
    delivered = response.status >= 200 && response.status < 300
    if (!delivered) {
      responseBody = (await response.text().catch(() => ''))?.slice(
        0,
        MAX_CAPTURED_RESPONSE_BODY
      )
      error = `Webhook delivery to ${url} failed with status ${response.status}`
    }
  } catch (e) {
    error = e instanceof Error ? e.message : String(e)
  }

  if (deliveryId && services.webhookService) {
    try {
      await services.webhookService.recordAttempt(deliveryId, {
        statusCode,
        responseBody,
        error,
        delivered,
      })
    } catch (storeError) {
      services.logger.error(
        `Failed to record webhook delivery attempt for ${deliveryId}`,
        storeError
      )
    }
  }

  if (!delivered) {
    throw new Error(error ?? `Webhook delivery to ${url} failed`)
  }
}
