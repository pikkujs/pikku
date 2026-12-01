/**
 * A cookie store a virtual user keeps across its requests; see {@link
 * createCookieJar}.
 */
export interface VirtualUserCookieJar {
  fetch: typeof fetch
  clear(): void
  /** Take in raw `Set-Cookie` values from a response this jar did not fetch. */
  absorb(setCookies: readonly string[]): void
  readonly empty: boolean
}

/**
 * A cookie store for a virtual user's session, so a request that signs in
 * leaves the session cookie behind for the requests after it.
 *
 * @example snippet: virtualUserCookieJar
 */
export const createCookieJar = (apiUrl: string): VirtualUserCookieJar => {
  const jar = new Map<string, string>()
  const origin = new URL(apiUrl).origin
  const absorb = (setCookies: readonly string[]) => {
    for (const raw of setCookies) {
      const [pair] = raw.split(';')
      const separator = pair!.indexOf('=')
      if (separator > 0) {
        const name = pair!.slice(0, separator)
        const value = pair!.slice(separator + 1)
        if (value) {
          jar.set(name, value)
        } else {
          jar.delete(name)
        }
      }
    }
  }
  return {
    absorb,
    fetch: async (input, init) => {
      const headers = new Headers(init?.headers)
      headers.set('origin', origin)
      // The caller's own cookie header wins per name: a request that already
      // carries a session is stating which one it means, and emitting the jar's
      // copy alongside it sends the same name twice.
      const caller = headers.get('cookie')
      const named = new Set(
        (caller ?? '')
          .split(';')
          .map((pair) => pair.split('=')[0]?.trim())
          .filter(Boolean)
      )
      const held = [...jar]
        .filter(([name]) => !named.has(name))
        .map(([name, value]) => `${name}=${value}`)
      if (held.length > 0 || caller) {
        headers.set('cookie', [caller, ...held].filter(Boolean).join('; '))
      }
      const response = await fetch(input, { ...init, headers })
      absorb(response.headers.getSetCookie())
      return response
    },
    clear: () => jar.clear(),
    get empty() {
      return jar.size === 0
    },
  }
}
