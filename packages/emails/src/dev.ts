import { readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { loadPeer } from './peer.js'
import type { ViteDevServer } from 'vite'

export interface EmailSourceOptions {
  /** The emails package: the directory with its `vite.config`. */
  root: string
  /** The module that exports the project's `renderEmail`, relative to `root`. */
  entry?: string
  /** The Vite config to use, relative to `root`. Vite looks for one when it is left out. */
  configFile?: string
  /**
   * Output that is generated from files Vite does not see as source, such as
   * compiled messages. `run` is called before a load when something under
   * `watch` changed since the last run.
   */
  generated?: { watch: string; run: () => void | Promise<void> }
}

export interface EmailSource<Module> {
  /** The entry module, as it is on disk now. */
  load(): Promise<Module>
  close(): Promise<void>
}

const newestChange = (path: string): number => {
  const stat = statSync(path, { throwIfNoEntry: false })
  if (!stat) return 0
  if (!stat.isDirectory()) return stat.mtimeMs
  return readdirSync(path).reduce(
    (newest, name) => Math.max(newest, newestChange(join(path, name))),
    stat.mtimeMs
  )
}

/**
 * Loads a project's emails from source through Vite's SSR module loader, with
 * the project's own Vite config (so `emailStyles` runs). Every `load` starts
 * from what is on disk, so an edit to a component, a message or the theme shows
 * on the next call. For `pikku dev` only: a production send uses the build.
 */
export const createEmailSource = <Module = Record<string, unknown>>({
  root,
  entry = 'src/index.ts',
  configFile,
  generated,
}: EmailSourceOptions): EmailSource<Module> => {
  const base = resolve(root)
  let server: Promise<ViteDevServer> | undefined
  let generatedAt = -1
  let queue: Promise<unknown> = Promise.resolve()

  const start = () =>
    (server ??= loadPeer('vite', () => import('vite'), 'createEmailSource')
      .then(({ createServer }) =>
        createServer({
          root: base,
          ...(configFile ? { configFile: resolve(base, configFile) } : {}),
          appType: 'custom',
          logLevel: 'warn',
          clearScreen: false,
          server: { middlewareMode: true, hmr: false, ws: false, watch: null },
          optimizeDeps: { noDiscovery: true, include: [] },
        })
      )
      .catch((error: unknown) => {
        // a broken config is read again on the next load, once it is fixed
        server = undefined
        throw error
      }))

  const load = async (): Promise<Module> => {
    if (generated) {
      const changed = newestChange(resolve(base, generated.watch))
      if (changed > generatedAt) {
        await generated.run()
        // after it ran: a run that failed is tried again on the next load
        generatedAt = changed
      }
    }
    const vite = await start()
    vite.moduleGraph.invalidateAll()
    return (await vite.ssrLoadModule(resolve(base, entry))) as Module
  }

  return {
    load: () => {
      const next = queue.then(load, load)
      queue = next.catch(() => {})
      return next
    },
    close: async () => {
      const running = server
      server = undefined
      await (await running?.catch(() => undefined))?.close()
    },
  }
}
