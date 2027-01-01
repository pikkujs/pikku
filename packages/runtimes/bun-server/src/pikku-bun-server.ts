import type { Server as BunServer, ServerWebSocket } from 'bun'

import type { MCPAuthOptions } from '@pikku/modelcontextprotocol'

import type { CoreConfig } from '@pikku/core/types'
import { onShutdownSignals, stopSingletonServices } from '@pikku/core/lifecycle'
import type { Logger } from '@pikku/core/services'
import { pikkuState } from '@pikku/core/state'
import type { LocalContentConfig } from '@pikku/core/services/local-content'
import {
  createLocalContentRequestHandler,
  type LocalContentRequestHandler,
} from '@pikku/core/services/local-content-request-handler'
import {
  fetchData,
  httpRouter,
  type HTTPMethod,
  PikkuFetchHTTPRequest,
  PikkuFetchHTTPResponse,
} from '@pikku/core/http'
import {
  logRoutes as logRegisterRoutes,
  type RunHTTPWiringOptions,
} from '@pikku/core/http'
import { logChannels } from '@pikku/core/channel'
import { PayloadTooLargeError } from '@pikku/core/errors'
import type { PikkuLocalChannelHandler } from '@pikku/core/channel/local'
import { runLocalChannel } from '@pikku/core/channel/local'
import { compileAllSchemas } from '@pikku/core/schema'

import { resolve } from 'node:path'

import { getEventHubDistributor } from '@pikku/core/internal/event-hub'

import {
  asContentRequestResponder,
  asSignedContentVerifier,
  parseContentSizeLimit,
  type SignedContentVerifier,
} from '@pikku/core/services/local-content'

/** The largest request body Bun takes unless it is told otherwise. */
const BUN_MAX_REQUEST_BODY_SIZE = 128 * 1024 * 1024

export type StaticMount = {
  urlPrefix: string
  directory: string
  spaFallback?: boolean
  /**
   * Serve from an explicit key → path map instead of from `directory`, which is
   * then unused. Keys are mount-relative request paths (`index.html`,
   * `assets/app-a1b2c3.js`).
   *
   * This exists for assets that are not laid out as a directory at all: a
   * `bun build --compile` binary embeds each file and hands back an opaque
   * `/$bunfs/…` path, so the only way to find one is to have recorded it at
   * build time.
   */
  assets?: Record<string, string>
}

const BUN_IDLE_TIMEOUT = 10

const DEFAULT_FRONTEND_IDLE_TIMEOUT = 120

/** Below the 10 s most container runtimes wait, so services still get to stop. */
const DEFAULT_SHUTDOWN_GRACE_PERIOD_MS = 8_000

/** Calls `done` once the whole body of `response` has been handed on. */
const onceSent = (
  response: Response,
  method: string,
  done: () => void
): Response => {
  if (!response.body || method === 'HEAD') {
    done()
    return response
  }
  return new Response(
    response.body.pipeThrough(new TransformStream({ flush: done })),
    response
  )
}

export type BunServerConfig = CoreConfig & {
  port: number
  hostname?: string
  /**
   * Seconds a connection may sit idle before Bun closes it. Left unset, Bun's
   * own default (10s) applies, which cuts quiet SSE streams and long polls
   * whose heartbeat is slower than that. Bun's maximum is 255; 0 disables the
   * timeout.
   */
  idleTimeout?: number
  staticMounts?: StaticMount[]
  /**
   * The `fetch` of a server-rendered frontend. It gets every request that no
   * static mount and no wired route claims.
   *
   * `/api` is never handed to it: that is the base URL generated clients call on
   * a single origin, so an `/api/*` path that is not wired as written is
   * dispatched to the backend without the prefix.
   */
  frontendFetch?: (request: Request) => Response | Promise<Response>
  /**
   * `idleTimeout` for a request handed to `frontendFetch`, from the moment its
   * body has been read until its response has been sent, so a rendered page is
   * not cut off while a deferred boundary or a server function is still
   * working. Defaults to `idleTimeout`, or 120 when that is unset too.
   */
  frontendIdleTimeout?: number
  healthCheckPath?: string
  /**
   * How long a stopping server waits for open requests, streams and sockets
   * before it closes them. Default 8s, as in `PikkuNodeHTTPServer`.
   */
  shutdownGracePeriodMs?: number
  /** The largest request body in bytes, 10 MiB by default. A larger one gets a 413. */
  maxBodySize?: number
  /**
   * Serve the `LocalContent` upload and asset prefixes. Pass the same config the
   * `LocalContent` service was built from — it is that service which hands the
   * browser these URLs, and a prefix that disagrees produces a 404 naming
   * nothing. Mirrors `PikkuNodeHTTPServerConfig.content`.
   *
   * Leave it out when `singletonServices.content` answers the requests for its
   * own URLs (`ContentRequestResponder`).
   */
  content?: LocalContentConfig
}

export type PikkuBunServerOptions = RunHTTPWiringOptions & {
  /**
   * Parsed content of `.pikku/mcp/mcp.gen.json`. When provided and non-empty,
   * `@pikku/modelcontextprotocol` is dynamically imported and the MCP server is
   * mounted at `mcpPath` via the SDK's fetch-native (Web Standard) transport.
   * Import the JSON statically so bundlers (esbuild) inline it — no file read.
   * Mirrors `PikkuNodeHTTPServerOptions.mcpJson`.
   */
  mcpJson?: { tools?: unknown[]; resources?: unknown[]; prompts?: unknown[] }
  /**
   * Path the MCP server is mounted at when `mcpJson` is provided. Default `/mcp`.
   */
  mcpPath?: string
  /**
   * Further MCP endpoints to mount beside `mcpJson`, each its own server with
   * its own tool list. This is how one project serves several connectors: a
   * client pointed at one endpoint lists that endpoint's tools and no others.
   *
   * Mirrors `PikkuNodeHTTPServerOptions.mcpSurfaces`.
   */
  mcpSurfaces?: Array<{
    mcpJson: { tools?: unknown[]; resources?: unknown[]; prompts?: unknown[] }
    mcpPath: string
  }>
  /**
   * What the MCP endpoint advertises to a client it has refused: the
   * authorization servers that mint its tokens, the scopes it understands, and
   * a name for the resource. Every field defaults from the request, so an app
   * that is its own authorization server needs none of it.
   */
  mcpAuth?: MCPAuthOptions
  /**
   * The `LocalContent` that signed the content URLs, which verifies them.
   * Defaults to `singletonServices.content`.
   */
  localContent?: SignedContentVerifier
}

type WsData = { channelHandler: PikkuLocalChannelHandler }

const isSerializable = (data: unknown): boolean =>
  !(
    typeof data === 'string' ||
    data instanceof ArrayBuffer ||
    data instanceof Uint8Array ||
    data instanceof Int8Array ||
    data instanceof Uint16Array ||
    data instanceof Int16Array ||
    data instanceof Uint32Array ||
    data instanceof Int32Array ||
    data instanceof Float32Array ||
    data instanceof Float64Array
  )

/**
 * Bun-native Pikku server built on Bun.serve.
 *
 * Handles HTTP via the fetch handler and WebSocket via Bun.serve's native
 * websocket handler (which is backed by uWebSockets internally).
 */
/**
 * Work the process owes its app on the way down, run around the service
 * teardown `enableExitOnSignals` already does. A failing hook is logged and
 * shutdown continues: a process that has been told to stop has to stop.
 */
export type ShutdownHooks = {
  beforeStop?: () => void | Promise<void>
  afterStop?: () => void | Promise<void>
}

/** Whether every `%` escape in a URL path can be decoded. `/users/%` cannot. */
const isDecodable = (pathname: string): boolean => {
  try {
    decodeURIComponent(pathname)
    return true
  } catch {
    return false
  }
}

export class PikkuBunServer {
  private server: BunServer<WsData> | null = null
  private readonly options: RunHTTPWiringOptions
  private readonly mcpJson?: PikkuBunServerOptions['mcpJson']
  private readonly mcpPath: string
  private readonly mcpSurfaces: PikkuBunServerOptions['mcpSurfaces']
  private readonly mcpAuth?: MCPAuthOptions
  private mcpMounts: Array<{
    path: string
    isDefault: boolean
    ownsPath: (pathname: string) => boolean
    handler: (request: Request) => Promise<Response>
  }> = []
  private isBareDiscoveryPath?: (pathname: string) => boolean
  private readonly localContent?: LocalContentRequestHandler

  constructor(
    private readonly config: BunServerConfig,
    private readonly logger: Logger,
    options: PikkuBunServerOptions = {}
  ) {
    const {
      mcpJson,
      mcpPath,
      mcpSurfaces,
      mcpAuth,
      localContent,
      ...httpOptions
    } = options
    this.mcpJson = mcpJson
    this.mcpPath = mcpPath ?? '/mcp'
    this.mcpSurfaces = mcpSurfaces
    this.mcpAuth = mcpAuth
    this.options = {
      ...httpOptions,
      maxBodySize: httpOptions.maxBodySize ?? config.maxBodySize,
    }
    this.localContent = config.content
      ? createLocalContentRequestHandler({
          content: config.content,
          logger,
          // Resolved per request: `singletonServices` is populated after the
          // server is constructed, so reading it here would always miss.
          getVerifier: () =>
            localContent ??
            asSignedContentVerifier(
              pikkuState(null, 'package', 'singletonServices')?.content
            ),
        })
      : undefined
  }

  /** The app's content service, when it answers the requests for its own URLs. */
  private hostContent() {
    return asContentRequestResponder(
      pikkuState(null, 'package', 'singletonServices')?.content
    )
  }

  /**
   * What Bun may let through: as much as the largest upload or body the config
   * allows. Bun refuses anything over 128 MiB by itself, whatever `sizeLimit`
   * says. Everything but an upload is still held to `maxBodySize`.
   */
  private largestRequestBody(): number {
    const { sizeLimit } = this.config.content ?? {}
    return Math.max(
      BUN_MAX_REQUEST_BODY_SIZE,
      this.options.maxBodySize ?? 0,
      sizeLimit ? parseContentSizeLimit(sizeLimit) : 0,
      this.hostContent()?.maxUploadBytes ?? 0
    )
  }

  public async init(): Promise<void> {
    compileAllSchemas(this.logger)
    logRegisterRoutes(this.logger)
    logChannels(this.logger)
    await this.initMCP()
  }

  private async initMCP(): Promise<void> {
    const surfaces = [
      ...(this.mcpJson
        ? [{ mcpJson: this.mcpJson, mcpPath: this.mcpPath, isDefault: true }]
        : []),
      ...(this.mcpSurfaces ?? []).map((surface) => ({
        ...surface,
        isDefault: false,
      })),
    ]
    if (surfaces.length === 0) return

    for (const { mcpJson, mcpPath, isDefault } of surfaces) {
      const { tools = [], resources = [], prompts = [] } = mcpJson
      if (tools.length + resources.length + prompts.length === 0) continue
      try {
        const { PikkuMCPServer, isBareDiscoveryPath } =
          await import('@pikku/modelcontextprotocol')
        this.isBareDiscoveryPath = isBareDiscoveryPath
        const mcpServer = new PikkuMCPServer(
          {
            name: 'pikku',
            version: '1.0.0',
            mcpJSON: mcpJson,
            capabilities: {
              ...(tools.length > 0 && { tools: {} }),
              ...(resources.length > 0 && { resources: {} }),
              ...(prompts.length > 0 && { prompts: {} }),
            },
          },
          this.logger
        )
        await mcpServer.init()
        const { handler, ownsPath } = mcpServer.createFetchHandler({
          path: mcpPath,
          auth: this.mcpAuth,
        })
        this.mcpMounts.push({ path: mcpPath, isDefault, handler, ownsPath })
        this.logger.info(`pikku-bun-server: MCP mounted at ${mcpPath}`)
      } catch (err) {
        this.logger.warn(
          `pikku-bun-server: MCP could not be mounted at ${mcpPath} — ${err instanceof Error ? err.message : String(err)}`
        )
      }
    }

    // `/mcp` claims everything under `/mcp/`, so a surface nested inside
    // another endpoint's path is only ever reached if the longer path is
    // offered the request first.
    this.mcpMounts.sort((a, b) => b.path.length - a.path.length)
  }

  public async start(): Promise<void> {
    const { config, logger, options } = this

    const handleMessage = async (
      ws: ServerWebSocket<WsData>,
      message: string | Buffer
    ) => {
      const { channelHandler } = ws.data
      if (typeof message === 'string') {
        const result = await channelHandler.message(message)
        if (result) ws.send(JSON.stringify(result))
      } else {
        const bytes =
          message instanceof ArrayBuffer
            ? new Uint8Array(message)
            : new Uint8Array(
                message.buffer,
                message.byteOffset,
                message.byteLength
              )
        const result = await channelHandler.binaryMessage(bytes)
        if (result) await channelHandler.sendBinary(result)
      }
    }

    this.server = Bun.serve<WsData>({
      port: config.port,
      hostname: config.hostname,
      ...(config.idleTimeout !== undefined && {
        idleTimeout: config.idleTimeout,
      }),
      maxRequestBodySize: this.largestRequestBody(),

      fetch: async (req, server) => {
        if (!isDecodable(new URL(req.url).pathname)) {
          return new Response('Bad Request', { status: 400 })
        }
        const backendRequest = this.toBackendRequest(req)

        if (req.headers.get('upgrade')?.toLowerCase() === 'websocket') {
          // Bun's parser enforces body framing before this handler runs, so the
          // native body read is safe here (and only here).
          const pikkuReq = new PikkuFetchHTTPRequest(backendRequest, {
            trustedFraming: true,
            maxBodySize: options.maxBodySize,
            remoteAddress: server.requestIP(req)?.address,
          })
          const pikkuRes = new PikkuFetchHTTPResponse()
          const channelHandler = await runLocalChannel({
            channelId: crypto.randomUUID(),
            request: pikkuReq,
            response: pikkuRes,
            route: new URL(backendRequest.url).pathname,
          })
          if (!channelHandler) {
            return new Response('Forbidden', { status: 403 })
          }
          const upgraded = server.upgrade(req, { data: { channelHandler } })
          if (upgraded) return undefined as unknown as Response
          return new Response('WebSocket upgrade failed', { status: 500 })
        }

        if (
          config.healthCheckPath &&
          new URL(backendRequest.url).pathname === config.healthCheckPath
        ) {
          return new Response('{"ok":true}', {
            headers: { 'content-type': 'application/json' },
          })
        }

        if (this.mcpMounts.length > 0) {
          // `ownsPath` rather than `mcpPath`, because the OAuth discovery
          // document the challenge points at lives outside the endpoint. The
          // path-less one is claimed by every endpoint, so the default answers
          // it rather than whichever sorted first.
          const pathname = new URL(backendRequest.url).pathname
          const mount = this.isBareDiscoveryPath?.(pathname)
            ? this.mcpMounts.find((m) => m.isDefault)
            : this.mcpMounts.find((m) => m.ownsPath(pathname))
          if (mount) {
            return await mount.handler(backendRequest)
          }
        }

        // Ahead of static mounts and routing: these prefixes belong to the
        // content service, and `fetchData` would answer them with a 404 since
        // no wiring claims them.
        const contentResponse = this.localContent
          ? await this.localContent(req)
          : await this.hostContent()?.handleContentRequest(req)
        if (contentResponse) {
          return contentResponse
        }

        const staticResponse = await this.serveStaticFiles(req)
        if (staticResponse) {
          return staticResponse
        }

        if (config.frontendFetch && this.isFrontendRequest(req)) {
          return await this.serveFrontend(
            config.frontendFetch,
            req,
            (seconds) => server.timeout(req, seconds)
          )
        }

        // Bun's parser enforces body framing before this handler runs, so the
        // native body read is safe here (and only here).
        const pikkuReq = new PikkuFetchHTTPRequest(backendRequest, {
          trustedFraming: true,
          maxBodySize: options.maxBodySize,
          remoteAddress: server.requestIP(req)?.address,
        })
        const pikkuRes = new PikkuFetchHTTPResponse()
        await fetchData(pikkuReq, pikkuRes, {
          respondWith404: true,
          ...options,
        })
        const response = pikkuRes.toResponse()
        if (response.status === 404) {
          const fallback = await this.serveSpaFallback(req)
          if (fallback) {
            return fallback
          }
        }
        return response
      },

      websocket: {
        sendPings: false,
        idleTimeout: 0,
        pong: (ws) => ws.data.channelHandler.pong(),
        open: (ws: ServerWebSocket<WsData>) => {
          const { channelHandler } = ws.data
          channelHandler.registerOnSend((data) => {
            ws.send(isSerializable(data) ? JSON.stringify(data) : (data as any))
          })
          channelHandler.registerOnSendBinary((data) => {
            ws.send(data, true)
          })
          channelHandler.registerPing(() => ws.ping())
          channelHandler.registerTransportClose((code) => {
            ws.close(code)
          })
          // Attached to the process's event hub, so a function's publish reaches
          // this socket once a subscribe function has subscribed it.
          const distributor = getEventHubDistributor()
          const backend = distributor?.deliveryFor('local')
          if (distributor && backend) {
            distributor.attach(channelHandler, backend, undefined)
          }
          Promise.resolve(channelHandler.open()).catch((error: unknown) => {
            logger.error(`Error opening websocket channel: ${error}`)
          })
        },

        message: (ws: ServerWebSocket<WsData>, message) => {
          handleMessage(ws, message).catch((error: unknown) => {
            logger.error(`Error handling websocket message: ${error}`)
          })
        },

        close: (ws: ServerWebSocket<WsData>, code: number) => {
          const { channelHandler } = ws.data
          Promise.resolve(channelHandler.transportClosed(code)).catch(
            (error: unknown) => {
              logger.error(`Error closing websocket channel: ${error}`)
            }
          )
        },
      },
    })

    logger.info(
      `pikku-bun-server: listening on http://${config.hostname ?? 'localhost'}:${this.port}`
    )
  }

  /**
   * The port the server is actually listening on.
   *
   * Not the same as `config.port` whenever that is `0`: the OS picks a free
   * port at bind time, and a parent process that was told `0` has no other way
   * to find out which one. Falls back to the requested port before `start()`.
   */
  public get port(): number {
    return this.server?.port ?? this.config.port
  }

  private isWired(method: string, pathname: string): boolean {
    return Boolean(
      httpRouter.match(method.toLowerCase() as HTTPMethod, pathname)
    )
  }

  private isApiPath(pathname: string): boolean {
    return pathname === '/api' || pathname.startsWith('/api/')
  }

  private toBackendRequest(req: Request): Request {
    if (!this.config.frontendFetch) return req
    const url = new URL(req.url)
    if (
      !this.isApiPath(url.pathname) ||
      this.isWired(req.method, url.pathname)
    ) {
      return req
    }
    const unprefixed = url.pathname.slice('/api'.length) || '/'
    if (this.isApiPath(unprefixed)) return req
    url.pathname = unprefixed
    return new Request(url, req)
  }

  private isFrontendRequest(req: Request): boolean {
    const { pathname } = new URL(req.url)
    // An unwired OPTIONS is the backend's CORS preflight.
    return (
      req.method !== 'OPTIONS' &&
      !this.isApiPath(pathname) &&
      !this.isWired(req.method, pathname)
    )
  }

  private async withBoundedBody(req: Request): Promise<Request> {
    if (!req.body) return req
    const body = await new PikkuFetchHTTPRequest(req, {
      trustedFraming: true,
      maxBodySize: this.options.maxBodySize,
    }).arrayBuffer()
    return new Request(req, { body })
  }

  private async serveFrontend(
    frontendFetch: NonNullable<BunServerConfig['frontendFetch']>,
    req: Request,
    setIdleTimeout: (seconds: number) => void
  ): Promise<Response> {
    const usual = this.config.idleTimeout ?? BUN_IDLE_TIMEOUT
    const rendering =
      this.config.frontendIdleTimeout ??
      this.config.idleTimeout ??
      DEFAULT_FRONTEND_IDLE_TIMEOUT
    // Bun keeps a request's timeout on its connection after the response.
    const restore = () => setIdleTimeout(usual)
    try {
      const bounded = await this.withBoundedBody(req)
      if (rendering === usual) return await frontendFetch(bounded)
      setIdleTimeout(rendering)
      return onceSent(await frontendFetch(bounded), req.method, restore)
    } catch (error) {
      restore()
      if (error instanceof PayloadTooLargeError) {
        return new Response('Payload Too Large', { status: 413 })
      }
      this.logger.error(
        `pikku-bun-server: the frontend failed to render ${new URL(req.url).pathname}`,
        error
      )
      return new Response('Internal Server Error', { status: 500 })
    }
  }

  private matchesPrefix(pathname: string, prefix: string): boolean {
    // A root mount covers the whole tree; the generic test below would match
    // only `/` itself, since nothing starts with `//`.
    if (prefix === '' || prefix === '/') {
      return true
    }
    return pathname === prefix || pathname.startsWith(`${prefix}/`)
  }

  /**
   * Resolve the mounts a GET/HEAD request could be served from, or null when
   * static serving does not apply to this request at all.
   */
  private staticMountCandidates(
    req: Request
  ): { pathname: string; mounts: StaticMount[] } | null {
    const mounts = this.config.staticMounts
    if (!mounts?.length || (req.method !== 'GET' && req.method !== 'HEAD')) {
      return null
    }
    const pathname = decodeURIComponent(new URL(req.url).pathname)
    if (this.config.frontendFetch && this.isApiPath(pathname)) {
      return null
    }
    return {
      pathname,
      mounts: mounts.filter((mount) =>
        this.matchesPrefix(pathname, mount.urlPrefix)
      ),
    }
  }

  /**
   * Serve an exact file hit only. A miss falls through to route dispatch, so a
   * mount at `/` cannot swallow the API — the app shell is served afterwards by
   * `serveSpaFallback`, once dispatch has had its chance and produced a 404.
   */
  private async serveStaticFiles(req: Request): Promise<Response | null> {
    const candidates = this.staticMountCandidates(req)
    if (!candidates) {
      return null
    }

    for (const mount of candidates.mounts) {
      const key = candidates.pathname
        .slice(mount.urlPrefix.length)
        .replace(/^\/+/, '')
      const result = await this.resolveStaticFile(mount, key)
      if (result === 'rejected') {
        // A key that escaped the mount directory is refused outright rather
        // than falling through, which would answer a traversal attempt with a
        // 200 and the app shell.
        return new Response('Not Found', { status: 404 })
      }
      if (result) {
        return new Response(req.method === 'HEAD' ? null : result)
      }
    }

    return null
  }

  /**
   * Last resort for a client-side route: dispatch has already 404'd, so an
   * unmatched path under a `spaFallback` mount is the SPA's own routing.
   */
  private async serveSpaFallback(req: Request): Promise<Response | null> {
    const candidates = this.staticMountCandidates(req)
    if (!candidates) {
      return null
    }

    for (const mount of candidates.mounts) {
      if (!mount.spaFallback) {
        continue
      }
      const index = await this.resolveStaticFile(mount, 'index.html')
      if (index && index !== 'rejected') {
        return new Response(req.method === 'HEAD' ? null : index)
      }
    }

    return null
  }

  /**
   * `'rejected'` is kept distinct from `null` because the two must not share a
   * fate: a missing file is a candidate for the SPA fallback, while a key that
   * resolved outside the mount directory must never be. An `assets` mount never
   * produces `'rejected'` at all — a map lookup has no directory to escape.
   */
  private async resolveStaticFile(
    mount: StaticMount,
    key: string
  ): Promise<ReturnType<typeof Bun.file> | 'rejected' | null> {
    if (mount.assets) {
      const assetPath = mount.assets[key === '' ? 'index.html' : key]
      if (!assetPath) {
        return null
      }
      const asset = Bun.file(assetPath)
      return (await asset.exists()) ? asset : null
    }

    const directory = resolve(mount.directory)
    const targetPath =
      key === '' ? resolve(directory, 'index.html') : resolve(directory, key)
    if (targetPath !== directory && !targetPath.startsWith(`${directory}/`)) {
      return 'rejected'
    }
    let file = Bun.file(targetPath)
    if (!(await file.exists())) {
      const indexPath = resolve(targetPath, 'index.html')
      if (!indexPath.startsWith(`${directory}/`)) {
        return 'rejected'
      }
      file = Bun.file(indexPath)
      if (!(await file.exists())) {
        return null
      }
    }
    return file
  }

  public async stop(): Promise<void> {
    const server = this.server
    if (!server) return
    this.server = null
    const graceMs =
      this.config.shutdownGracePeriodMs ?? DEFAULT_SHUTDOWN_GRACE_PERIOD_MS
    let timer: ReturnType<typeof setTimeout> | undefined
    const elapsed = new Promise<true>((resolve) => {
      timer = setTimeout(() => resolve(true), graceMs)
    })
    try {
      if (await Promise.race([server.stop(), elapsed])) {
        this.logger.warn(
          `pikku-bun-server: shutdown grace (${graceMs}ms) elapsed, closing ${server.pendingRequests} requests and ${server.pendingWebSockets} sockets`
        )
        await server.stop(true)
      }
    } finally {
      clearTimeout(timer)
    }
  }

  public enableExitOnSignals(hooks?: ShutdownHooks): void {
    /**
     * Every step of the shutdown is isolated from the ones after it. Sharing
     * one catch means a hook that throws takes the service teardown and the
     * socket close down with it, leaving the process to exit with connections
     * still open and services still holding their handles.
     */
    const phase = async (name: string, run: () => void | Promise<void>) => {
      try {
        await run()
      } catch (error) {
        this.logger.error(
          `pikku-bun-server: ${name} failed during shutdown`,
          error
        )
      }
    }
    const shutdown = async (signal: string) => {
      this.logger.info(`pikku-bun-server: ${signal} received, stopping`)
      try {
        await phase('beforeStop', () => hooks?.beforeStop?.())
        // Open requests still need the services to finish.
        await phase('stopping the server', () => this.stop())
        await phase('stopping singleton services', () =>
          stopSingletonServices()
        )
        await phase('afterStop', () => hooks?.afterStop?.())
      } finally {
        process.exit(0)
      }
    }
    // `shutdown` handles every phase error itself and always exits
    onShutdownSignals((signal) => shutdown(signal))
  }
}
