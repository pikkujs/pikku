import { isIPv4 } from 'node:net'

/** The address to bind: `--host` when given, else IPv4 loopback. */
export const resolveBindHost = (host: string | undefined): string => {
  if (host === '') {
    throw new Error('--host needs an address, for example --host 0.0.0.0')
  }
  return host ?? '127.0.0.1'
}

/** Whether only this machine can reach a server bound to `host`. */
export const isLoopbackHost = (host: string): boolean =>
  host === 'localhost' ||
  host === '::1' ||
  (isIPv4(host) && host.startsWith('127.'))

/**
 * The host this machine reaches a server bound to `host` at, as written in a
 * URL. A wildcard bind and the default both answer on localhost; any other
 * address answers only on itself.
 */
export const urlHostFor = (host: string): string => {
  if (['127.0.0.1', 'localhost', '0.0.0.0', '::'].includes(host)) {
    return 'localhost'
  }
  return host.includes(':') ? `[${host}]` : host
}
