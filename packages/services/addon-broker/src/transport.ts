import { AsyncLocalStorage } from 'node:async_hooks'
import type { ConnectorFetch } from '@pikku/connectors'

const requests = new AsyncLocalStorage<ConnectorFetch>()

// Imported as "fetch" only inside the generated connector modules.
export function brokerFetch(input: string | URL, init: RequestInit = {}) {
  const send = requests.getStore()
  if (!send) throw new Error('No active connector request')
  return send(String(input), init)
}

export async function withTransport<T>(
  send: ConnectorFetch,
  run: () => Promise<T>
) {
  let open = true
  let used = false
  let completed = false
  try {
    const value = await requests.run(async (url, init) => {
      if (!open || used) throw new Error('Unexpected connector request')
      used = true
      const response = await send(url, init)
      completed = true
      return response
    }, run)
    if (!completed)
      throw new Error('Connector did not complete its HTTP request')
    return value
  } finally {
    open = false
  }
}

// For host connections that resolve to an OAuth or API bearer token.
export function bearerTransport(send: ConnectorFetch) {
  return (token: string, url: string, init: RequestInit) => {
    if (!token) throw new Error('Missing connector credential')
    const headers = new Headers(init.headers)
    headers.set('authorization', 'Bearer ' + token)
    return send(url, { ...init, headers })
  }
}
