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
const pattern = (text: string, part: string) =>
  new RegExp('^' + text.split('*').map(literal).join(part) + '$')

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
    !pattern(host, '[a-z0-9-]+').test(url.host)
  )
    throw new BadRequestError('Use an address like ' + host + '.')
  return url.host
}

const actionsOf = ({ reads, writes }: Profile): ServiceAction[] => [
  ...Object.keys(reads).map((name) => ({ name, effect: 'read' as const })),
  ...Object.keys(writes).map((name) => ({ name, effect: 'write' as const })),
]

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

function matches(request: string, method: string, path: string) {
  const [expected, template] = request.split(' ') as [string, string]
  return (
    method === expected &&
    // An encoded slash or an unfilled placeholder is not an id.
    !/%2f|%5c|%7b|%7d/i.test(path) &&
    pattern(template, '[^/]+').test(path)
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
    const result = await this.call({ ...account, ...check })
    if (result.state === 'done') return 'accepted'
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
    let input: unknown
    if (handler.input) {
      try {
        input = await handler.input.parseAsync(
          structuredClone({ ...call.input, ...profile.input })
        )
      } catch {
        throw new BadRequestError('The input does not fit this action.')
      }
    }
    const { variables, publicFields } = profile.configure?.(host) ?? {}
    const services = await entry.services(
      profile.credential,
      variables ?? {},
      publicFields
    )

    let sent = false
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
            url.origin !== 'https://' + host ||
            url.username ||
            url.password ||
            url.hash ||
            !matches(request, method, url.pathname)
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
      return {
        state: 'done',
        output: handler.output
          ? await handler.output.parseAsync(output)
          : output,
      }
    } catch {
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
