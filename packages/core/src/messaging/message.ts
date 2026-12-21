import type { StandardSchemaV1 } from '@standard-schema/spec'
import { isSecretValue, type Safe } from '../classification/secret-value.js'
import { BadRequestError } from '../errors/index.js'

export interface MessageContent {
  title?: string
  text: string
  severity?: 'info' | 'success' | 'warning' | 'error' | 'critical'
  /** A disclosure-safe summary suitable for every configured recipient. */
  error?: string
  actions?: readonly { label: string; url: string }[]
}

export interface MessageDefinition<
  S extends StandardSchemaV1 = StandardSchemaV1,
> {
  readonly name: string
  readonly description: string
  readonly schema: S
  render(data: StandardSchemaV1.InferOutput<S>): MessageContent
}

export function defineMessage<S extends StandardSchemaV1>(
  definition: MessageDefinition<S>
) {
  if (
    !definition.name.trim() ||
    !definition.description.trim() ||
    !definition.schema?.['~standard'] ||
    typeof definition.render !== 'function'
  )
    throw new Error('Invalid message definition')
  return Object.freeze(definition)
}

export function assertPlain(value: unknown, depth = 0): void {
  if (depth > 20 || isSecretValue(value))
    throw new Error('Unsafe message value')
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value))
  )
    return
  if (
    typeof value !== 'object' ||
    (!Array.isArray(value) &&
      Object.getPrototypeOf(value) !== Object.prototype &&
      Object.getPrototypeOf(value) !== null)
  )
    throw new Error('Expected JSON message data')
  for (const child of Object.values(value)) assertPlain(child, depth + 1)
}

/** {@link assertPlain} for a value the caller supplied, answered with a 400. */
export function assertPlainInput(value: unknown) {
  try {
    assertPlain(value)
  } catch (error) {
    throw new BadRequestError((error as Error).message)
  }
}

export async function parseMessage<S extends StandardSchemaV1>(
  definition: MessageDefinition<S>,
  input: unknown
): Promise<StandardSchemaV1.InferOutput<S>> {
  assertPlainInput(input)
  const result = await definition.schema['~standard'].validate(input)
  if (result.issues) throw new BadRequestError('Invalid message data')
  assertPlain(result.value)
  return result.value
}

export function renderText(content: MessageContent): string {
  assertPlain(content)
  if (!content.text?.trim()) throw new Error('Missing message text')
  const actions = (content.actions ?? []).map(({ label, url }) => {
    const link = new URL(url)
    if (
      !['https:', 'http:'].includes(link.protocol) ||
      link.username ||
      link.password ||
      /[\r\n]/.test(url) ||
      !label.trim()
    )
      throw new Error('Unsafe message action')
    return label + ' — ' + url
  })
  return [content.title, content.text, content.error, ...actions]
    .filter(Boolean)
    .join('\n\n')
}

export interface MessageOptions {
  destination?: string
  idempotencyKey?: string
}
export interface MessageReceipt {
  deliveryId: string
}
export interface MessageSender {
  /** True only when the enqueue operation deduplicates by idempotency key. */
  readonly idempotent?: boolean
  send<
    S extends StandardSchemaV1,
    const T extends StandardSchemaV1.InferInput<NoInfer<S>>,
  >(
    definition: MessageDefinition<S>,
    data: T & Safe<T>,
    options?: MessageOptions
  ): Promise<MessageReceipt>
}
