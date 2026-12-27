import { lookup } from 'node:dns/promises'
import { request as httpsRequest } from 'node:https'
import { BlockList, isIP } from 'node:net'
import type { ConnectorFetch } from './oauth.js'

/** The request never left this computer, so nothing can have happened. */
export class NotSent extends Error {}

type Range = readonly [address: string, prefix: number]
const blockList = (v4: readonly Range[], v6: readonly Range[]) => {
  const list = new BlockList()
  for (const [address, prefix] of v4) list.addSubnet(address, prefix, 'ipv4')
  for (const [address, prefix] of v6) list.addSubnet(address, prefix, 'ipv6')
  return list
}

// Machine credentials are served here, or an IPv4 address is wrapped in an IPv6
// one and could be such an address. No configuration may open these.
const closed = blockList(
  [
    ['169.254.0.0', 16],
    ['100.100.100.200', 32],
    ['168.63.129.16', 32],
    ['192.0.0.192', 32],
  ],
  [
    ['fe80::', 10],
    ['64:ff9b::', 16],
    ['2002::', 16],
    ['2001::', 32],
    ['fd00:ec2::', 32],
    ['fd20:ce::254', 128],
  ]
)

const reserved = blockList(
  [
    ['0.0.0.0', 8],
    ['10.0.0.0', 8],
    ['100.64.0.0', 10],
    ['127.0.0.0', 8],
    ['172.16.0.0', 12],
    ['192.0.0.0', 24],
    ['192.0.2.0', 24],
    ['192.88.99.0', 24],
    ['192.168.0.0', 16],
    ['198.18.0.0', 15],
    ['198.51.100.0', 24],
    ['203.0.113.0', 24],
    ['224.0.0.0', 3],
  ],
  [
    ['2001::', 23],
    ['2001:db8::', 32],
    ['3fff::', 20],
  ]
)
// Everything public in IPv6 is in here. Addresses that wrap an IPv4 one are not.
const global = blockList([], [['2000::', 3]])

export function addressKind(address: string): 'public' | 'private' | 'closed' {
  const family = isIP(address)
  if (!family) return 'private'
  const type = family === 4 ? 'ipv4' : 'ipv6'
  if (type === 'ipv6' && address.startsWith('::') && address !== '::1')
    return 'closed'
  if (closed.check(address, type)) return 'closed'
  if (reserved.check(address, type)) return 'private'
  return type === 'ipv4' || global.check(address, type) ? 'public' : 'private'
}

export type PublicFetchOptions = {
  /** Exact `host:port` pairs on a private network, from server configuration only. */
  privateHosts?: readonly string[]
  /** The largest answer to accept, in bytes. */
  maxBytes?: number
  resolve?: (host: string) => Promise<readonly string[]>
  connect?: typeof httpsRequest
}

/** A slow name lookup must not outlast the caller's time limit. */
async function beforeAbort<T>(work: Promise<T>, signal: AbortSignal) {
  const cancelled = new NotSent('The request was cancelled.')
  let stop!: () => void
  const aborted = new Promise<never>((_, fail) => {
    stop = () => fail(cancelled)
  })
  signal.addEventListener('abort', stop)
  try {
    if (signal.aborted) stop()
    return await Promise.race([aborted, work])
  } finally {
    signal.removeEventListener('abort', stop)
  }
}

const resolveHost = async (host: string) =>
  (await lookup(host, { all: true, order: 'ipv4first' })).map((a) => a.address)

/**
 * A fetch for addresses a person had a say in. It resolves the name once,
 * refuses private addresses and connects to exactly the address it checked, so
 * a name cannot point elsewhere by the time the request is made. It never
 * follows a redirect.
 */
export function publicFetch(options: PublicFetchOptions = {}): ConnectorFetch {
  const allowed = new Set(options.privateHosts?.map((h) => h.toLowerCase()))
  const maxBytes = options.maxBytes ?? 4_000_000
  const resolve = options.resolve ?? resolveHost
  const connect = options.connect ?? httpsRequest

  async function addressOf(url: URL) {
    const host = url.hostname.replace(/^\[|\]$/g, '')
    const addresses = isIP(host)
      ? [host]
      : await resolve(host).catch(() => {
          throw new NotSent('This address could not be found.')
        })
    const mayBePrivate = allowed.has(url.hostname + ':' + (url.port || '443'))
    for (const address of addresses) {
      const kind = addressKind(address)
      if (kind === 'closed' || (kind === 'private' && !mayBePrivate))
        throw new NotSent('This address is not on the public internet.')
    }
    const [address] = addresses
    if (!address) throw new NotSent('This address could not be found.')
    return { address, servername: isIP(host) ? undefined : host }
  }

  return async (input, init) => {
    const url = new URL(input)
    if (url.protocol !== 'https:' || url.username || url.password)
      throw new NotSent('Only plain https addresses can be used.')
    const signal = init.signal ?? AbortSignal.timeout(30_000)
    // Let the platform turn any kind of body into bytes and a content type.
    const { method, headers, body } = new Request(url, {
      method: init.method,
      headers: init.headers,
      body: init.body,
    })
    const bytes = body && Buffer.from(await new Response(body).arrayBuffer())
    headers.set('host', url.host)
    headers.set('accept-encoding', 'identity')
    if (bytes) headers.set('content-length', String(bytes.length))
    const { address, servername } = await beforeAbort(addressOf(url), signal)

    return new Promise<Response>((done, fail) => {
      const request = connect(
        {
          host: address,
          servername,
          port: url.port || 443,
          path: url.pathname + url.search,
          method,
          headers: Object.fromEntries(headers),
          agent: false,
          signal,
        },
        (answer) => {
          const status = answer.statusCode ?? 0
          const refuse = (reason: string) => {
            fail(new Error(reason))
            request.destroy()
          }
          if (status >= 300 && status < 400)
            return refuse('The service answered with a redirect.')
          if ((answer.headers['content-encoding'] ?? 'identity') !== 'identity')
            return refuse('The service answered in an unexpected encoding.')
          const chunks: Buffer[] = []
          let size = 0
          answer.on('data', (chunk: Buffer) => {
            size += chunk.length
            if (size > maxBytes) return refuse('The answer is too large.')
            chunks.push(chunk)
          })
          answer.on('error', fail)
          answer.on('end', () => {
            const received = new Headers()
            const raw = answer.rawHeaders
            for (let i = 0; i < raw.length; i += 2)
              received.append(raw[i]!, raw[i + 1]!)
            const empty = status === 204 || status === 205
            try {
              done(
                new Response(empty ? null : Buffer.concat(chunks), {
                  status,
                  headers: received,
                })
              )
            } catch (error) {
              fail(error as Error)
            }
          })
        }
      )
      request.on('error', fail)
      // Also covers an answer that was cut off and one that switches protocols.
      request.on('close', () => fail(new Error('No complete answer came.')))
      request.end(bytes ?? undefined)
    })
  }
}
