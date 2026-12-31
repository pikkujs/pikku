import { createReadStream } from 'fs'
import { stat } from 'fs/promises'
import { Readable } from 'stream'
import type { Logger } from '@pikku/core/services'
import {
  UploadTooLargeError,
  parseContentSizeLimit,
  resolveContentRequestTarget,
  streamUploadToFile,
  type LocalContentConfig,
  type SignedContentVerification,
  type SignedContentVerifier,
} from './local-content.js'

/**
 * The server half of {@link LocalContent}.
 *
 * `LocalContent` hands out `PUT <uploadUrlPrefix>/<key>` upload URLs and signed
 * `GET <assetUrlPrefix>/<key>` read URLs, but it cannot answer either: it is a
 * `ContentService`, not a transport. Something in the serving path has to, and
 * until now only `@pikku/node-http-server` did — so the very same project served
 * under Bun handed the browser upload URLs that 404ed, with nothing naming the
 * cause.
 *
 * Expressed in Web `Request`/`Response` so every runtime can share one
 * implementation rather than each re-deriving the signature check. Returns
 * `null` for anything that is not a content request, which is the caller's
 * signal to carry on with its normal routing.
 */
export type LocalContentRequestHandler = (
  request: Request
) => Promise<Response | null>

/**
 * Options for {@link createLocalContentRequestHandler}. `content` must match
 * the config the {@link LocalContent} service was built with, and `getVerifier`
 * must return that service.
 */
export type LocalContentRequestHandlerOptions = {
  content: LocalContentConfig
  logger: Logger
  /**
   * Resolved per request rather than passed by value: a runtime may only be
   * able to reach the content service through `singletonServices`, which is not
   * populated until after the server is constructed.
   */
  getVerifier: () => SignedContentVerifier | undefined
}

const matchesPrefix = (pathname: string, prefix: string) =>
  pathname === prefix || pathname.startsWith(`${prefix}/`)

/**
 * What a public file is served as: a picture of a kind a browser shows safely
 * is served as that kind, from its extension (the key the app's image field
 * built, whose bytes were checked at upload). Anything else stays a download,
 * so a public bucket can never serve a page or a script.
 */
const PUBLIC_IMAGE_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
}
/**
 * The type a public file is served as: a picture's own, and for everything else
 * one a browser only downloads, so an uploaded page never runs on the app's origin.
 */
export const publicContentType = (path: string): string =>
  PUBLIC_IMAGE_TYPES[path.slice(path.lastIndexOf('.')).toLowerCase()] ??
  'application/octet-stream'

/**
 * The bytes a `Range` header asks for, both ends included. `null` when the
 * whole file is the answer: no header, one that is not understood, or several
 * ranges at once. `'none'` when it starts after the end of the file.
 */
const requestedRange = (
  header: string | null,
  size: number
): { start: number; end: number } | 'none' | null => {
  const match = header?.match(/^bytes=(\d*)-(\d*)$/)
  if (!match || (!match[1] && !match[2])) return null
  const [, from, to] = match
  // `bytes=-500` is the last 500 bytes.
  const start = from ? Number(from) : Math.max(0, size - Number(to))
  const end = from && to ? Math.min(Number(to), size - 1) : size - 1
  if (from && to && Number(to) < start) return null
  return start >= size ? 'none' : { start, end }
}

const contentKey = (pathname: string, prefix: string) =>
  pathname.slice(prefix.length).replace(/^\/+/, '')

const text = (status: number, body: string) =>
  new Response(body, {
    status,
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  })

/**
 * Creates the request handler that serves {@link LocalContent}: signed `PUT`
 * uploads under `uploadUrlPrefix`, and `GET`/`HEAD` reads under
 * `assetUrlPrefix`, whole or the part a `Range` header asks for.
 *
 * Uploads always require a valid signature; reads require one unless the file
 * is public. Paths that escape the content root are refused with 400, and
 * uploads over `sizeLimit` (default `1mb`) with 413. When no verifier is
 * available, every signed request is refused and the misconfiguration is logged
 * once.
 */
export const createLocalContentRequestHandler = ({
  content,
  logger,
  getVerifier,
}: LocalContentRequestHandlerOptions): LocalContentRequestHandler => {
  // Logged at most once. An unverifiable request is attacker-triggerable, so
  // this reports a startup misconfiguration rather than per-request news.
  let loggedMissingVerifier = false

  const validateSignedAssetRequest = (
    requestUrl: URL
  ): SignedContentVerification => {
    const verifier = getVerifier()
    if (verifier) return verifier.verifySignedURL(requestUrl)
    if (!loggedMissingVerifier) {
      loggedMissingVerifier = true
      logger.error(
        'pikku: refusing signed asset requests — no LocalContent is available to verify them. Pass `localContent` or expose it as `singletonServices.content`.'
      )
    }
    return { ok: false, status: 403, body: 'Invalid signed URL' }
  }

  const handleUpload = async (
    request: Request,
    requestUrl: URL,
    pathname: string
  ): Promise<Response> => {
    // Uploads are presigned exactly like reads: getUploadURL mints a signed URL
    // and this verifies it before writing. Without this an unauthenticated PUT
    // could write arbitrary bytes to any key under the content root — the write
    // side had none of the signature checking the read side has always had.
    const signed = validateSignedAssetRequest(requestUrl)
    if (!signed.ok) {
      return text(signed.status, signed.body)
    }

    const key = contentKey(pathname, content.uploadUrlPrefix)
    const target = resolveContentRequestTarget(content.localFileUploadPath, key)
    if (!target) {
      return text(400, 'Invalid path')
    }

    try {
      await streamUploadToFile(
        request.body
          ? Readable.fromWeb(request.body as never)
          : (async function* () {})(),
        target.path,
        parseContentSizeLimit(content.sizeLimit ?? '1mb')
      )
    } catch (error) {
      if (error instanceof UploadTooLargeError) {
        return text(413, 'Content too large')
      }
      throw error
    }
    return new Response(null, { status: 200 })
  }

  const handleAsset = async (
    request: Request,
    requestUrl: URL,
    pathname: string
  ): Promise<Response> => {
    const key = contentKey(pathname, content.assetUrlPrefix)
    const target = resolveContentRequestTarget(content.localFileUploadPath, key)
    if (!target) {
      return text(400, 'Invalid path')
    }

    if (target.visibility === 'private') {
      const signed = validateSignedAssetRequest(requestUrl)
      if (!signed.ok) {
        return text(signed.status, signed.body)
      }
    }
    const targetPath = target.path

    try {
      const file = await stat(targetPath)
      if (!file.isFile()) {
        return new Response(null, { status: 404 })
      }

      const headers: Record<string, string> = {
        'accept-ranges': 'bytes',
        'content-length': String(file.size),
        'content-type':
          target.visibility === 'public'
            ? publicContentType(targetPath)
            : 'application/octet-stream',
        'x-content-type-options': 'nosniff',
      }
      if (request.method === 'HEAD') {
        return new Response(null, { status: 200, headers })
      }
      // A player asks for a part of a film to jump to it.
      const range = requestedRange(request.headers.get('range'), file.size)
      if (range === 'none') {
        return new Response(null, {
          status: 416,
          headers: { 'content-range': `bytes */${file.size}` },
        })
      }
      if (range) {
        headers['content-length'] = String(range.end - range.start + 1)
        headers['content-range'] =
          `bytes ${range.start}-${range.end}/${file.size}`
      }
      // Streamed rather than buffered: assets are user uploads, and their size
      // is bounded by `sizeLimit` at write time, not by anything here.
      return new Response(
        Readable.toWeb(
          createReadStream(targetPath, range ?? {})
        ) as ReadableStream,
        { status: range ? 206 : 200, headers }
      )
    } catch {
      return new Response(null, { status: 404 })
    }
  }

  return async (request) => {
    let requestUrl: URL
    try {
      requestUrl = new URL(request.url)
    } catch {
      return null
    }

    const pathname = decodeURIComponent(requestUrl.pathname)

    if (
      request.method === 'PUT' &&
      matchesPrefix(pathname, content.uploadUrlPrefix)
    ) {
      return handleUpload(request, requestUrl, pathname)
    }

    if (
      (request.method === 'GET' || request.method === 'HEAD') &&
      matchesPrefix(pathname, content.assetUrlPrefix)
    ) {
      return handleAsset(request, requestUrl, pathname)
    }

    return null
  }
}
