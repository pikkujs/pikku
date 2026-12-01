import {
  readVirtualUserHttpResponse,
  type VirtualUserHttpResponse,
} from '@pikku/core/virtual-user'

/** How to send one JSON request, for `postScenarioJson`. */
export interface ScenarioJsonRequest {
  /** Serialised as the JSON body. Omit for a request that carries none. */
  body?: unknown
  /** Sent alongside `content-type: application/json`, and may override it. */
  headers?: Record<string, string>
  /** Defaults to `POST` — the method every scenario route here answers. */
  method?: string
  /**
   * The `fetch` to send it with. Pass a `VirtualUserCookieJar`'s to keep the
   * session; the global `fetch` otherwise, which is what a step asserting on a
   * sessionless call wants.
   */
  fetch?: typeof fetch
}

/**
 * POST JSON somewhere and report what came back, without throwing on a 4xx/5xx.
 *
 * Every scenario that reaches past a virtual user was writing this by hand — the same
 * `content-type`, the same `JSON.stringify`, the same drain — and the copies had
 * drifted: some returned `res.json()`, which loses the status and throws
 * outright when the target answers an empty body or an HTML error page. A
 * refusal is the expected outcome of a permissions scenario, so it has to
 * survive as data.
 *
 * @example snippet: scenarioHttpStep
 */
export const postScenarioJson = async <T = unknown>(
  url: string,
  {
    body,
    headers,
    method = 'POST',
    fetch: send = fetch,
  }: ScenarioJsonRequest = {}
): Promise<VirtualUserHttpResponse<T>> =>
  readVirtualUserHttpResponse<T>(
    await send(url, {
      method,
      headers: { 'content-type': 'application/json', ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  )
