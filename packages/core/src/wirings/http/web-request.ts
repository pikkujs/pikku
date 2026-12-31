import type { PikkuHTTPRequest } from './http.types.js'
import type { PikkuHTTPResponse } from './http.types.js'
import { PikkuFetchHTTPResponse } from './pikku-fetch-http-response.js'

/** A parsed query nests `a.b=1` and may hold a repeated name as a list; this writes both back as they came. */
const appendQuery = (
  params: URLSearchParams,
  key: string,
  value: unknown
): void => {
  if (value === undefined || value === null) return
  if (Array.isArray(value)) {
    for (const item of value) appendQuery(params, key, item)
  } else if (typeof value === 'object') {
    for (const [name, item] of Object.entries(value)) {
      appendQuery(params, `${key}.${name}`, item)
    }
  } else {
    params.append(key, String(value))
  }
}

/**
 * Converts a {@link PikkuHTTPRequest} into a web `Request`, for handing it to a library that speaks the fetch API.
 *
 * Without `baseUrl` the origin is built from `x-forwarded-proto` and
 * `x-forwarded-host` (then `host`), which any client can set. Pass `baseUrl`
 * unless the host sits behind a proxy that overwrites those headers.
 *
 * @param req - The request to convert. Its body is streamed, not buffered.
 * @param baseUrl - The origin to resolve the path against.
 */
export function toWebRequest(req: PikkuHTTPRequest, baseUrl?: string): Request {
  const proto = req.header('x-forwarded-proto') ?? 'http'
  const host =
    req.header('x-forwarded-host') ?? req.header('host') ?? 'localhost'
  const url = new URL(req.path(), baseUrl ?? `${proto}://${host}`)

  for (const [key, value] of Object.entries(req.query())) {
    appendQuery(url.searchParams, key, value)
  }

  const headers = new Headers(req.headers())

  const method = req.method().toUpperCase()
  const hasBody = !['GET', 'HEAD', 'OPTIONS'].includes(method)

  if (!hasBody) {
    return new Request(url, { method, headers })
  }

  return new Request(url, {
    method,
    headers,
    body: new ReadableStream({
      async pull(controller) {
        try {
          const buffer = await req.arrayBuffer()
          if (buffer.byteLength > 0) {
            controller.enqueue(new Uint8Array(buffer))
          } else {
            const contentType = (
              headers.get('content-type') || ''
            ).toLowerCase()
            const parsed = await req.json()
            if (
              parsed &&
              typeof parsed === 'object' &&
              Object.keys(parsed as object).length > 0
            ) {
              let reconstructed: string
              if (contentType.includes('application/x-www-form-urlencoded')) {
                reconstructed = new URLSearchParams(
                  parsed as Record<string, string>
                ).toString()
              } else {
                reconstructed = JSON.stringify(parsed)
              }
              controller.enqueue(new TextEncoder().encode(reconstructed))
            }
          }
        } catch {}
        controller.close()
      },
    }),
    // @ts-ignore - duplex is needed for streaming body in Node.js
    duplex: 'half',
  })
}

const SKIP_RESPONSE_HEADERS = new Set(['content-length', 'transfer-encoding'])

function collectSetCookieHeaders(webResponse: Response): string[] {
  const seen = new Set<string>()
  const values: string[] = []

  const add = (cookie: string) => {
    if (!cookie || seen.has(cookie)) {
      return
    }
    seen.add(cookie)
    values.push(cookie)
  }

  const headersWithGetSetCookie = webResponse.headers as Headers & {
    getSetCookie?: () => string[]
  }

  if (typeof headersWithGetSetCookie.getSetCookie === 'function') {
    for (const cookie of headersWithGetSetCookie.getSetCookie()) {
      add(cookie)
    }
  } else {
    webResponse.headers.forEach((value, name) => {
      if (name.toLowerCase() === 'set-cookie') {
        add(value)
      }
    })
  }

  return values
}

/**
 * Content types whose bodies are text. Everything else is bytes.
 *
 * The distinction matters because reading a body as text is lossy for anything
 * that is not valid UTF-8: every byte that does not decode becomes U+FFFD, and
 * re-encoding turns each of those into three bytes. A WASM module or an ONNX
 * model served that way arrives larger than it left and no longer parses, with
 * a 200 and no error anywhere to say why.
 */
const TEXTUAL_CONTENT_TYPE =
  /^(text\/|application\/(json|javascript|ecmascript|xml|x-www-form-urlencoded)|[^;]*\+(json|xml)\b)/i

/**
 * Read a response body as text where that is meaningful, and as bytes
 * otherwise. An absent content type is treated as text, which is what a body
 * built from a string gets by default and so preserves existing behaviour.
 */
async function readBody(
  webResponse: Response
): Promise<string | Uint8Array | null> {
  const contentType = webResponse.headers.get('content-type')
  if (contentType === null || TEXTUAL_CONTENT_TYPE.test(contentType)) {
    const text = await webResponse.text()
    return text === '' ? null : text
  }
  const bytes = new Uint8Array(await webResponse.arrayBuffer())
  return bytes.byteLength === 0 ? null : bytes
}

/**
 * Copies a web `Response`'s status, headers, cookies and body onto a {@link PikkuHTTPResponse}.
 *
 * This is what happens when a pikku function returns a `Response`. `Content-Length`
 * and `Transfer-Encoding` are dropped, multiple `Set-Cookie` headers are kept, and an SSE
 * body is streamed through when the target supports it.
 */
export async function applyWebResponse(
  res: PikkuHTTPResponse,
  webResponse: Response
): Promise<void> {
  if (res.statusCode !== webResponse.status) res.status(webResponse.status)

  const setCookieValues = collectSetCookieHeaders(webResponse)

  webResponse.headers.forEach((value, name) => {
    const lower = name.toLowerCase()
    if (SKIP_RESPONSE_HEADERS.has(lower)) {
      return
    }
    if (lower === 'set-cookie') {
      return
    }
    if (lower === 'location') {
      res.redirect(value, webResponse.status)
    } else {
      res.header(name, value)
    }
  })

  if (setCookieValues.length > 0) {
    res.header('Set-Cookie', setCookieValues)
  }

  if (
    webResponse.body &&
    res instanceof PikkuFetchHTTPResponse &&
    webResponse.headers.get('content-type')?.startsWith('text/event-stream')
  ) {
    res.send(webResponse.body as never)
    return
  }

  const body = await readBody(webResponse)
  if (body !== null) {
    if (res.send) {
      res.send(body)
    } else {
      res.arrayBuffer(body)
    }
  }
}
