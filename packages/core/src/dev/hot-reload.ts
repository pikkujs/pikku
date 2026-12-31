import { watch, type FSWatcher } from 'node:fs'
import { basename, join, resolve, relative } from 'node:path'

import { pikkuState } from '../pikku-state.js'
import { clearMiddlewareCache } from '../middleware-runner.js'
import { clearPermissionsCache } from '../permissions.js'
import { clearChannelMiddlewareCache } from '../channel-middleware-runner.js'
import { httpRouter } from '../wirings/http/routers/http-router.js'
import type { Logger } from '../services/logger.js'
import type { CorePikkuFunctionConfig } from '../function/functions.types.js'
import {
  createModuleRunner,
  isTopLevelAwaitLimitation,
} from './module-runner.js'
import { registeringImporters } from './importers.js'

export { reloadGeneratedMeta, reconcileAddonRegistry } from './reload-meta.js'

interface PikkuDevReloaderOptions {
  srcDirectories: string[]
  logger: Logger
}

const isFunctionConfig = (
  value: unknown
): value is CorePikkuFunctionConfig<any, any> => {
  return (
    typeof value === 'object' &&
    value !== null &&
    'func' in value &&
    typeof (value as { func?: unknown }).func === 'function'
  )
}

const SKIPPED_DIRECTORIES = new Set(['node_modules', 'dist', 'build'])

const isWatchedTsFile = (filename: string): boolean => {
  const directories = filename.split(/[\\/]/).slice(0, -1)
  if (
    directories.some((d) => SKIPPED_DIRECTORIES.has(d) || d.startsWith('.'))
  ) {
    return false
  }
  return (
    filename.endsWith('.ts') &&
    !filename.endsWith('.test.ts') &&
    !filename.endsWith('.d.ts') &&
    // Hidden files: editor/sed atomic-write temps must never trigger a reload.
    !basename(filename).startsWith('.')
  )
}

/** Codegen wires these itself. Only what imports one is run again. */
const isGenerated = (filename: string): boolean => filename.endsWith('.gen.ts')

/** Not every reload failure is a mistake in the file: pikku's reloader emits
 *  `cjs`, which has no way to express top-level `await`, so a perfectly valid
 *  module can fail here forever. Saying so outright saves the reader from
 *  hunting a bug that is not in their code. The stack is dropped in that case
 *  because it points into esbuild rather than at anything actionable. */
const reloadFailureReason = (error: Error): string => {
  if (isTopLevelAwaitLimitation(error)) {
    return (
      `  ${error.message}\n` +
      '  This is a pikku limitation, not a mistake in your file: the hot-reloader compiles to `cjs`, ' +
      'which cannot express top-level `await`. Move the awaited work into a function, or restart the ' +
      'dev server to pick the file up.'
    )
  }
  return `  ${error.stack ?? error.message}`
}

/** Controls a running {@link pikkuDevReloader}. */
export interface PikkuDevReloaderHandle {
  close: () => void
  /** Re-import every file changed since the last drain (post-codegen, once
   *  fresh meta is in state). */
  reimportPending: () => Promise<void>
  /**
   * Import the files of the functions this process should serve but has not
   * registered: `functions` maps a function id to the file and export codegen
   * found it in. Run after codegen, it registers a function whose file change
   * the reloader never saw, so the server stops answering "Function not found"
   * for a function `.pikku` already lists. Returns the ids it imported.
   */
  importMissing: (
    functions: Iterable<[string, { path: string; exportedName: string }]>
  ) => Promise<string[]>
}

/**
 * Watches the source directories and hot-swaps changed function exports into the
 * running process, for `pikku dev`.
 *
 * Each changed `.ts` file (not tests, `.d.ts`, `.gen.ts` or hidden files), and
 * each file with functions or wirings that imports a changed one, is
 * re-imported after a 50ms debounce; every export that looks like a function
 * config replaces the registered one, and the HTTP router and middleware,
 * permission and channel-middleware caches are reset so re-run wirings take
 * effect. A file that fails to import is logged and the old code is kept.
 *
 * Development only: it executes whatever is written to the watched directories.
 *
 * @param options - `srcDirectories` to watch and the `logger` reloads report to.
 * @returns A handle to stop watching and to re-import files after codegen.
 */
export async function pikkuDevReloader(
  options: PikkuDevReloaderOptions
): Promise<PikkuDevReloaderHandle> {
  const { srcDirectories, logger } = options
  const absSrcDirs = srcDirectories.map((d) => resolve(d))
  const watchers: FSWatcher[] = []

  const functionsMap = pikkuState(null, 'function', 'functions')
  const moduleRunner = createModuleRunner()

  const handleFileChange = async (changedTsFile: string) => {
    const start = Date.now()
    const reloadedNames: string[] = []
    const addedNames: string[] = []

    const srcDir = absSrcDirs.find((d) => changedTsFile.startsWith(d))
    if (!srcDir) return

    // knowledge: decisions/internals/hot-reload-reads-the-changed-source-never-a-compiled-copy.md
    const result = await moduleRunner.run(changedTsFile)
    if (!result.ok) {
      // Keeping the old code leaves the process disagreeing with the file on
      // disk, and the only symptom is stale output from a function that looks
      // correct in the editor — so the reason has to be printed here, where it
      // is still known, rather than left for the developer to reconstruct.
      logger.error(
        `Failed to import: ${relative(process.cwd(), changedTsFile)} (keeping old code)\n` +
          reloadFailureReason(result.error)
      )
      return
    }
    const mod = result.exports

    // knowledge: decisions/internals/hot-reload-writes-into-the-function-map-captured-at-startup.md
    for (const [exportName, exportValue] of Object.entries(mod)) {
      if (!isFunctionConfig(exportValue)) continue
      const isNew = !functionsMap.has(exportName)
      functionsMap.set(exportName, exportValue)
      if (isNew) addedNames.push(exportName)
      else reloadedNames.push(exportName)
    }

    // Re-importing re-ran the module’s wire* side effects, so reset the router
    // and caches even when no function export changed — a wiring-only edit has
    // to rebuild the route matchers too.
    clearMiddlewareCache()
    clearPermissionsCache()
    clearChannelMiddlewareCache()
    httpRouter.reset()

    if (reloadedNames.length > 0 || addedNames.length > 0) {
      const elapsed = Date.now() - start
      const parts: string[] = []
      if (reloadedNames.length > 0) parts.push(reloadedNames.join(', '))
      if (addedNames.length > 0) parts.push(`new: ${addedNames.join(', ')}`)
      logger.info(`Hot-reloaded: ${parts.join('; ')} (${elapsed}ms)`)
    }
  }

  let debounceTimer: ReturnType<typeof setTimeout> | undefined
  const pendingChanges = new Set<string>()
  // Files re-imported since the last reimportPending() drain, re-run after the
  // dev server's codegen pass so registrations skipped for missing meta retry.
  const postCodegenQueue = new Set<string>()

  const safeHandleFileChange = async (file: string) => {
    try {
      await handleFileChange(file)
    } catch (err) {
      logger.error(
        `Hot-reload error for ${relative(process.cwd(), file)}: ${err instanceof Error ? err.message : String(err)}`
      )
    }
  }

  const scheduleReload = (filePath: string) => {
    pendingChanges.add(filePath)
    if (debounceTimer) clearTimeout(debounceTimer)
    const flush = async () => {
      const changed = [...pendingChanges]
      pendingChanges.clear()
      const files = [
        ...changed.filter((file) => !isGenerated(file)),
        ...registeringImporters(absSrcDirs, changed, (name) =>
          SKIPPED_DIRECTORIES.has(name)
        ),
      ]
      for (const file of files) {
        postCodegenQueue.add(file)
        await safeHandleFileChange(file)
      }
    }
    // Fire-and-forget timer callback: safeHandleFileChange catches and logs
    // every error, so nothing can reject here.
    debounceTimer = setTimeout(() => void flush(), 50)
  }

  for (const srcDir of absSrcDirs) {
    try {
      const watcher = watch(
        srcDir,
        { recursive: true },
        (eventType, filename) => {
          if (filename && isWatchedTsFile(filename)) {
            scheduleReload(join(srcDir, filename))
          }
        }
      )
      watchers.push(watcher)
    } catch (err: any) {
      logger.error(
        `Failed to watch directory ${srcDir}: ${err?.message || err}`
      )
    }
  }

  logger.info(`Hot-reload active for: ${srcDirectories.join(', ')}`)

  return {
    close: () => {
      if (debounceTimer) clearTimeout(debounceTimer)
      for (const watcher of watchers) {
        watcher.close()
      }
      moduleRunner.clear()
    },
    reimportPending: async () => {
      const files = [...postCodegenQueue]
      postCodegenQueue.clear()
      for (const file of files) {
        await safeHandleFileChange(file)
      }
    },
    // knowledge: decisions/internals/hot-reload-imports-what-codegen-registered-and-the-process-lacks.md
    importMissing: async (functions) => {
      const missing = new Map<string, string[]>()
      for (const [id, { path, exportedName }] of functions) {
        if (functionsMap.has(id) || functionsMap.has(exportedName)) continue
        const file = resolve(path)
        const srcDir = absSrcDirs.find((d) => file.startsWith(d))
        if (
          !srcDir ||
          isGenerated(file) ||
          !isWatchedTsFile(relative(srcDir, file))
        )
          continue
        missing.set(file, [...(missing.get(file) ?? []), id])
      }
      const imported: string[] = []
      for (const [file, ids] of missing) {
        await safeHandleFileChange(file)
        imported.push(...ids.filter((id) => functionsMap.has(id)))
      }
      return imported
    },
  }
}
