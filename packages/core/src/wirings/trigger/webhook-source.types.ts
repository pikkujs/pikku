import type { StandardSchemaV1 } from '@standard-schema/spec'
import type { CorePikkuFunctionConfig } from '../../function/functions.types.js'
import type { HmacAlgorithm, SecretEncoding } from '../../utils/hmac.js'

export { PIKKU_INCOMING_WEBHOOK_QUEUE_NAME } from '../../services/incoming-webhook-queue.js'

/** `github` → `githubWebhookSecret`, `microsoft-outlook` → `microsoftOutlookWebhookSecret`. */
export const webhookSecretCredentialName = (source: string): string =>
  `${source.replace(/[-_]+([a-z0-9])/gi, (_, c: string) => c.toUpperCase())}WebhookSecret`

/** What every trigger source produces, whichever way it arrives. */
export type TriggerEvent<Name extends string = string, Data = unknown> = {
  /** The provider's event type; dispatched to the trigger named `<source>:<name>`. Empty dispatches to `<source>`. */
  name: Name
  /** The provider's event id, which de-duplicates redeliveries. */
  id?: string
  /** The user the event belongs to, which the source has established itself. The trigger runs as them. */
  pikkuUserId?: string
  data: Data
}

/** The request exactly as it arrived: providers sign the raw bytes, not re-serialised JSON. */
export type WebhookRequest = {
  body: Uint8Array
  headers: Record<string, string>
  method: string
  url: string
  query: Record<string, string>
}

/**
 * The events a request carries. A handshake returns nothing and answers
 * through `http.response` instead, which is sent only then.
 */
export type WebhookReceiveResult = { events: TriggerEvent[] }

/** The HTTP methods a webhook source can be mounted on. */
export type WebhookSourceMethod = 'post' | 'put' | 'get' | 'head'

/** Whatever `setup` wants back on the next deploy, for providers whose endpoints cannot be found by label. */
export type WebhookSourceState = Record<string, unknown>

/** What a webhook source's `check` and `setup` steps are given. */
export type WebhookLifecycleInput = {
  /** Always this deployment's own route: nothing can point it elsewhere. */
  url: string
  /** Stable across deploys of one app and stage, for providers that let endpoints be tagged and listed. */
  label: string
  /** The declared events some trigger is wired to. */
  events: string[]
  previous?: WebhookSourceState
}

/** Whether the provider-side registration matches what this deployment needs. */
export type WebhookCheckResult =
  | { status: 'ok' }
  | { status: 'missing' }
  | { status: 'drifted'; reason: string }

/** What `setup` did at the provider. */
export type WebhookSetupResult =
  | {
      status: 'created' | 'updated' | 'unchanged'
      state?: WebhookSourceState
    }
  /** The provider has no API for this: `instructions` tell a person what to set by hand. */
  | { status: 'manual'; instructions: string }

/** What a webhook source's `teardown` step is given. */
export type WebhookTeardownInput = {
  label: string
  previous?: WebhookSourceState
}

/** Whether `teardown` removed a registration or found none. */
export type WebhookTeardownResult = { status: 'deleted' | 'absent' }

/**
 * How a source's requests are signed. The declared forms cover a signature
 * over the raw body in one header; anything else — a timestamp in the signed
 * payload, form fields, a URL — is a function that says whether the request is
 * genuine, using the helpers in `@pikku/core/hmac`.
 */
export type WebhookVerify<Services = any> =
  | {
      hmac: {
        header: string
        /** Stripped from the header before comparing, such as `sha256=`. */
        prefix?: string
        algorithm: HmacAlgorithm
        encoding: 'hex' | 'base64'
        /** How the stored secret is encoded. Defaults to `utf8`. */
        secretEncoding?: SecretEncoding
      }
    }
  /** The provider sends the shared secret itself rather than a signature. */
  | { token: { header: string; prefix?: string } }
  /** The provider signs with a private key: the stored secret is its public key, as PEM. */
  | {
      publicKey: {
        header: string
        algorithm?: string
        dsaEncoding?: 'der' | 'ieee-p1363'
      }
    }
  | ((
      request: WebhookRequest,
      secret: string,
      services: Services
    ) => boolean | Promise<boolean>)

type SourceFunction<In, Out> = CorePikkuFunctionConfig<any, any> & {
  func: (services: any, data: In, wire: any) => Promise<Out>
}

/** What `wireTriggerWebhookSource` takes. */
export type CoreTriggerWebhookSource<
  Events extends Record<string, StandardSchemaV1> = Record<
    string,
    StandardSchemaV1
  >,
> = {
  /** Triggers subscribe to `<name>:<event>`. Unique across every kind of trigger source. */
  name: string
  /** Several for providers that verify the URL with a GET and deliver with a POST. */
  method?: WebhookSourceMethod | WebhookSourceMethod[]
  /** Defaults to `/webhooks/<name>`. */
  route?: string
  /** What the source can produce. Each event's data is validated against its schema before it is queued. */
  events?: Events
  /**
   * The credential holding the signing secret. Defaults to
   * {@link webhookSecretCredentialName}. Declaring `verify` declares this
   * credential too, as a singleton string, so it needs no `defineCredential`.
   */
  credential?: string
  /** What the secret is and where to find it, shown to whoever has to set it. */
  credentialDescription?: string
  /**
   * Checked before `receive` on every request. A request with a body is
   * refused when the credential is not set or the signature does not match.
   * A request without a body that fails the check — a HEAD probe, a
   * validation token in the query — still reaches `receive`, which may answer
   * it, but any events it returns are refused.
   */
  verify?: WebhookVerify
  /** Omitted: the JSON body is one event dispatched to the trigger named `<name>`. */
  receive?: SourceFunction<WebhookRequest, WebhookReceiveResult | void>
  check?: SourceFunction<WebhookLifecycleInput, WebhookCheckResult>
  setup?: SourceFunction<WebhookLifecycleInput, WebhookSetupResult>
  teardown?: SourceFunction<WebhookTeardownInput, WebhookTeardownResult>
}

/**
 * Generated metadata for one webhook source: its route and the function ids of its lifecycle steps.
 */
export type WebhookSourceMeta = {
  name: string
  method: WebhookSourceMethod | WebhookSourceMethod[]
  route: string
  events: string[]
  /**
   * The schema each event's data is validated against, by event name: the name
   * of a generated JSON schema. An event whose schema is not an exported
   * variable (written inline) has none.
   */
  eventSchemas?: Record<string, string>
  receive?: string
  check?: string
  setup?: string
  teardown?: string
  /**
   * How requests are verified, when the source declares `verify`. `header` and
   * `algorithm` are present only when written as string literals; a function
   * is recorded as `function` without its details.
   */
  verify?: WebhookVerifyMeta
  /** The credential holding the signing secret. Present when `verify` is declared. */
  credential?: string
}

/** What the generated metadata records about a webhook source's `verify`. */
export type WebhookVerifyMeta = {
  kind: 'hmac' | 'token' | 'publicKey' | 'function'
  header?: string
  algorithm?: string
}

/** Generated metadata for every webhook source, keyed by name. */
export type WebhookSourcesMeta = Record<string, WebhookSourceMeta>

/** One queued event on its way to its trigger. */
export type WebhookSourceJob = {
  source: string
  event: TriggerEvent
  /** Present when a store-backed service recorded the receipt. */
  receiptId?: string
}
