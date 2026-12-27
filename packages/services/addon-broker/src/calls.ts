import { BadRequestError, NotFoundError } from '@pikku/core/errors'
import { NotSent, publicFetch } from './addresses.js'
import { loadConnector, versionOf } from './catalogue.js'
import type { ConnectorFetch } from './oauth.js'
import { profiles, type Profile } from './profiles.js'
import { withTransport } from './transport.js'
import { z } from 'zod'

export type ServiceAction = { name: string; effect: 'read' | 'write' }
export type ActionDetails = ServiceAction & {
  description?: string
  /** JSON Schema of the input a caller supplies. Absent when it takes none. */
  input?: z.core.JSONSchema.JSONSchema
}
export type KeyService = {
  packageName: string
  title: string
  version: string
  /** What a customer's own address looks like, when the service needs one. */
  address?: string
  /** Whether a pasted key can be tested before it is saved. */
  testable: boolean
  actions: readonly ServiceAction[]
}
export type ServiceCall = {
  packageName: string
  /** The customer's own address, for a service that needs one. */
  address?: string
  action: string
  input?: Readonly<Record<string, unknown>>
  /** Read once, after the request has been checked. Its errors are passed on. */
  key: () => Promise<string>
}
export type CallResult =
  /** `output` is what the connector made of the answer. Do not trust it. */
  | { state: 'done'; output: unknown }
  | {
      state: 'failed'
      message: string
      /** What the service answered, if it did. */
      status?: number
      /** A write was sent and no clear refusal came back. Check before retrying. */
      mayHaveHappened: boolean
    }

const literal = (text: string) => text.replace(/[.+?^${}()|[\]\\]/g, '\\$&')

function hostOf(profile: Profile, address: string | undefined) {
  const { host } = new URL(profile.origin)
  if (!host.includes('*')) {
    if (address) throw new BadRequestError('This service has one address.')
    return host
  }
  const typed = address?.trim() ?? ''
  const url = URL.parse(typed.includes('://') ? typed : 'https://' + typed)
  if (
    url?.protocol !== 'https:' ||
    url.username ||
    url.password ||
    !new RegExp('^' + literal(host).replace('*', '[a-z0-9-]+') + '$').test(
      url.host
    )
  )
    throw new BadRequestError('Use an address like ' + host + '.')
  return url.host
}

const actionsOf = ({ reads, writes }: Profile): ServiceAction[] => [
  ...Object.keys(reads).map((name) => ({ name, effect: 'read' as const })),
  ...Object.keys(writes).map((name) => ({ name, effect: 'write' as const })),
]

/** The first field the connector would leave out without saying so. */
function droppedField(given: unknown, kept: unknown): string | undefined {
  if (typeof given !== 'object' || typeof kept !== 'object') return
  if (!given || !kept) return
  for (const [field, value] of Object.entries(given)) {
    if (value === undefined) continue
    if (!Object.hasOwn(kept, field)) return field
    const inside = droppedField(value, (kept as Record<string, unknown>)[field])
    if (inside !== undefined) return inside
  }
}

/** Without the parts the profile fills in for everyone. */
function inputSchema(input: z.ZodType, profile: Profile) {
  const schema = z.toJSONSchema(input, { io: 'input', unrepresentable: 'any' })
  const fixed = Object.keys(profile.input ?? {})
  return {
    ...schema,
    properties: Object.fromEntries(
      Object.entries(schema.properties ?? {}).filter(
        ([name]) => !fixed.includes(name)
      )
    ),
    required: schema.required?.filter((name) => !fixed.includes(name)),
  }
}

const id = /^[A-Za-z0-9_-]+$/
// Encoded, so it can hold spaces and any language, but nothing that could be
// read as more of the address: / \ ? # % ; or a control character.
const name = /^(?:[^/%;]|%(?!2[35f]|3[bf]|5c|[01][0-9a-f]|7f)[0-9a-f]{2})+$/i

/** Whether a part of the path is the field of the input it stands for. */
function isField(part: string, kind: string | undefined, value: unknown) {
  if (typeof value !== 'string' && typeof value !== 'number') return false
  if (!(kind === 'name' ? name : id).test(part)) return false
  if (kind?.endsWith('*') && !part.startsWith(kind.slice(0, -1))) return false
  if (part === String(value)) return true
  try {
    return decodeURIComponent(part) === String(value)
  } catch {
    return false
  }
}

/** Whether this is the one request a profile lists for an action and its input. */
export function fits(
  request: string,
  host: string,
  method: string,
  url: URL,
  input: Readonly<Record<string, unknown>>
) {
  const [expected, target] = request.split(' ') as [string, string]
  const [path, query] = target.split('?') as [string, string | undefined]
  const allowed = query?.split('&') ?? []
  const parts = url.pathname.split('/')
  const wanted = path.split('/')
  return (
    url.origin === 'https://' + host &&
    !url.username &&
    !url.password &&
    !url.hash &&
    method === expected &&
    parts.length === wanted.length &&
    wanted.every((want, i) => {
      const part = parts[i]!
      const field = /^\{(\w+)(?::([\w*]+))?\}(.*)$/.exec(want)
      if (!field) return part === want
      const [, key, kind, ending] = field as unknown as [
        string,
        string,
        string | undefined,
        string,
      ]
      return (
        part.endsWith(ending) &&
        isField(part.slice(0, part.length - ending.length), kind, input[key])
      )
    }) &&
    // `sort[0][field]` is part of `sort`.
    [...url.searchParams.keys()].every((key) =>
      allowed.includes(key.split('[')[0]!)
    )
  )
}

/**
 * Calls a service with an account's key. The host decides who may call what
 * before it gets here, and keeps the record. The caller never sees the key, and
 * neither does the connector.
 */
export class KeyCalls {
  constructor(private readonly send: ConnectorFetch = publicFetch()) {}

  private profile(packageName: string) {
    const profile = profiles.find((p) => p.packageName === packageName)
    if (!profile) throw new NotFoundError('This service is not available.')
    return profile
  }

  services(): KeyService[] {
    return profiles.map((profile) => ({
      packageName: profile.packageName,
      title: profile.title,
      version: versionOf(profile.packageName),
      address: profile.origin.includes('*')
        ? new URL(profile.origin).host
        : undefined,
      testable: profile.check !== undefined,
      actions: actionsOf(profile),
    }))
  }

  /** What each action does and takes. Loads the connector's code. */
  async describe(packageName: string): Promise<ActionDetails[]> {
    const profile = this.profile(packageName)
    const connector = await loadConnector(packageName)
    return actionsOf(profile).map((action) => {
      const handler = connector.get(action.name)?.handler
      return {
        ...action,
        description: handler?.description,
        input: handler?.input && inputSchema(handler.input, profile),
      }
    })
  }

  /** The host to store for a customer's own address. Throws if it does not fit. */
  address(packageName: string, address?: string) {
    return hostOf(this.profile(packageName), address)
  }

  /** Whether the service accepts a key, or `untested` when that is unknown. */
  async test(
    account: Pick<ServiceCall, 'packageName' | 'address' | 'key'>
  ): Promise<'accepted' | 'rejected' | 'untested'> {
    const { check } = this.profile(account.packageName)
    if (!check) return 'untested'
    const { action, input, answer } = check
    const result = await this.call({ ...account, action, input })
    if (result.state === 'done') {
      const { output } = result
      const isReal =
        answer === 'list'
          ? Array.isArray(output)
          : (output as Record<string, unknown> | null)?.[answer] != null
      return isReal ? 'accepted' : 'untested'
    }
    // A 403 may come from something in front of the service, so it proves nothing.
    return result.status === 401 ? 'rejected' : 'untested'
  }

  async call(call: ServiceCall): Promise<CallResult> {
    const { packageName, action } = call
    const profile = this.profile(packageName)
    const host = hostOf(profile, call.address)
    const isRead = Object.hasOwn(profile.reads, action)
    if (!isRead && !Object.hasOwn(profile.writes, action))
      throw new NotFoundError('This action is not available.')
    const request = (isRead ? profile.reads : profile.writes)[action]!
    const entry = (await loadConnector(packageName)).get(action)
    if (!entry) throw new NotFoundError('This action is not available.')

    const { handler } = entry
    let input: unknown = {}
    if (handler.input) {
      try {
        input = await handler.input.parseAsync(
          structuredClone({ ...call.input, ...profile.input })
        )
      } catch {
        throw new BadRequestError('The input does not fit this action.')
      }
    }
    // Otherwise a new title could go out as an empty one, and look like a success.
    const dropped = droppedField(call.input, input)
    if (dropped !== undefined)
      throw new BadRequestError(
        `This action cannot send ${JSON.stringify(dropped.slice(0, 50))}.`
      )
    const { variables, publicFields } = profile.configure?.(host) ?? {}
    const services = await entry.services(
      profile.credential,
      variables ?? {},
      publicFields
    )

    let sent = false
    let over = false
    let status: number | undefined
    // The connector may wrap what is thrown here, so keep the original.
    let stopped: { error: unknown } | undefined
    const stop = (error: unknown): never => {
      stopped = { error }
      throw error
    }
    const readKey = async () => {
      try {
        return await call.key()
      } catch (error) {
        return stop(error)
      }
    }
    try {
      const output = await withTransport(
        async (target, init) => {
          const url = new URL(target)
          const method = init.method ?? 'GET'
          if (
            !fits(request, host, method, url, input as Record<string, unknown>)
          )
            stop(new BadRequestError('The input does not fit this action.'))
          // Only the content type and body come from the connector.
          const headers = new Headers(profile.headers)
          headers.set('accept', 'application/json')
          headers.set('user-agent', 'pikku-broker')
          const contentType = new Headers(init.headers).get('content-type')
          if (contentType && init.body) headers.set('content-type', contentType)
          const key = await readKey()
          if (!/^[\x21-\x7e]+$/.test(key))
            stop(new BadRequestError('This key has characters no key has.'))
          headers.set(...profile.authenticate(key))
          // The connector stopped waiting, so the caller already has an answer.
          if (over) throw new NotSent('The request was cancelled.')
          sent = true
          const response = await this.send(url.href, {
            method,
            headers,
            body: init.body,
            redirect: 'error',
            signal: AbortSignal.timeout(15000),
          }).catch((error: unknown) => {
            if (error instanceof NotSent) sent = false
            throw error
          })
          status = response.status
          return response
        },
        () => handler.func(services, input)
      )
      // Not checked against the connector's own output schema: several of those
      // refuse what their service really sends, and a write that went through
      // must not look like one that failed.
      return { state: 'done', output }
    } catch {
      over = true
      if (stopped) throw stopped.error
      // What went wrong stays out of the message: it may quote the service.
      const refused = status !== undefined && status >= 400 && status < 500
      const answered = status !== undefined && status >= 400
      return {
        state: 'failed',
        message: answered
          ? 'The service answered ' + status + '.'
          : status !== undefined
            ? 'The service answered something unexpected.'
            : 'The service could not be reached.',
        ...(status !== undefined && { status }),
        mayHaveHappened: !isRead && sent && (!refused || status === 408),
      }
    }
  }
}
