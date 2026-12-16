import { existsSync, statSync } from 'fs'
import { join, resolve } from 'path'
import { pathToFileURL } from 'url'
import { register } from 'tsx/esm/api'
import { pikkuState } from '@pikku/core/state'

let tsxRegistered = false

function isBunRuntime(): boolean {
  return typeof (globalThis as { Bun?: unknown }).Bun !== 'undefined'
}

/**
 * Globally register tsx so subsequent `import()` calls go through Node's
 * normal resolver — yielding ONE module graph (and one shared pikkuState),
 * with tsx only stepping in to compile `.ts` and rewrite `.js → .ts`.
 *
 * `tsImport` from tsx/esm/api creates a fresh, isolated loader per call, so
 * modules imported through it have a different identity than modules already
 * loaded in the CLI process — that breaks anything that relies on shared
 * module state (e.g. `pikkuState` registrations from wireHTTPRoutes).
 */
function ensureTsxRegistered(): void {
  if (isBunRuntime()) return
  if (tsxRegistered) return
  register()
  tsxRegistered = true
}

let cliWorkflowsEvicted = false

/**
 * The CLI is itself a Pikku app, and its own generated wirings register into
 * the root package state the hosted app uses. Its `allWorkflow` and
 * `ciWorkflow` run only in `pikku all` and `pikku ci`, never in a process that
 * hosts an app, so the first app bootstrap takes them out of the workflow meta
 * and registrations. Left in, the app's workflow count includes them (the
 * "no per-workflow orchestrator queues" warning) and its queues could orchestrate
 * them. Runs once per process: a second call would drop the app's own.
 */
export function evictCliWorkflows(): void {
  if (cliWorkflowsEvicted) return
  cliWorkflowsEvicted = true
  pikkuState(null, 'workflows', 'meta', {})
  pikkuState(null, 'workflows', 'registrations').clear()
}

async function importUserPath(filePath: string): Promise<Record<string, any>> {
  return import(pathToFileURL(filePath).href)
}

/**
 * Load the generated `pikku-bootstrap.gen.{ts,js}` from the user's project,
 * which in turn pulls in all wiring/meta files so they register into
 * `pikkuState`.
 */
export async function loadUserBootstrap(pikkuDir: string): Promise<void> {
  const bootstrapTs = join(pikkuDir, 'pikku-bootstrap.gen.ts')
  const bootstrapJs = join(pikkuDir, 'pikku-bootstrap.gen.js')
  const bootstrapPath = existsSync(bootstrapTs) ? bootstrapTs : bootstrapJs
  ensureTsxRegistered()
  evictCliWorkflows()
  await importUserPath(bootstrapPath)
}

/**
 * Load the generated `pikku-bootstrap-scenarios.gen.{ts,js}`, which imports the
 * app bootstrap and then registers the scenarios, features and steps that are
 * deliberately kept out of it. Falls back to the app bootstrap for a project
 * generated before the split existed.
 */
export async function loadScenarioBootstrap(pikkuDir: string): Promise<void> {
  const scenarioTs = join(pikkuDir, 'pikku-bootstrap-scenarios.gen.ts')
  const scenarioJs = join(pikkuDir, 'pikku-bootstrap-scenarios.gen.js')
  const scenarioPath = existsSync(scenarioTs)
    ? scenarioTs
    : existsSync(scenarioJs)
      ? scenarioJs
      : null

  if (!scenarioPath) {
    await loadUserBootstrap(pikkuDir)
    return
  }

  ensureTsxRegistered()
  evictCliWorkflows()
  await importUserPath(scenarioPath)
}

/**
 * Import a user-source TypeScript file (e.g. their config or services
 * factory) so it can be loaded from inside @pikku/cli's compiled JS.
 */
export async function loadUserModule(
  filePath: string
): Promise<Record<string, any>> {
  ensureTsxRegistered()
  return importUserPath(filePath)
}

/**
 * {@link loadUserModule} for a file that may have changed since it was last
 * imported in this process. The URL carries the modification time, so a long
 * lived process reads the new contents rather than the module cache's copy.
 */
export async function loadFreshUserModule(
  filePath: string
): Promise<Record<string, any>> {
  ensureTsxRegistered()
  const mtime = statSync(filePath).mtimeMs
  // Bun keys its cache without a `file:` URL's query, and keeps a path's.
  if (isBunRuntime()) return import(`${filePath}?mtime=${mtime}`)
  const url = pathToFileURL(filePath)
  url.searchParams.set('mtime', String(mtime))
  return import(url.href)
}

/**
 * Load `createLocalServices` from the project's generated
 * `pikku-local-services.gen.{ts,js}` — the services `pikku serve` and
 * `pikku dev` boot the app on top of, shared with its generated local CLI.
 *
 * Loaded from the project rather than bundled with the CLI, so the file
 * resolves `@pikku/core` and `@pikku/kysely` from the same place the app does.
 */
export async function loadCreateLocalServices(
  rootDir: string,
  localServicesFile: string
): Promise<(...args: any[]) => Promise<Record<string, any>>> {
  const tsPath = resolve(rootDir, localServicesFile)
  const jsPath = tsPath.replace(/\.ts$/, '.js')
  const path = [tsPath, jsPath].find((candidate) => existsSync(candidate))
  if (!path) {
    throw new Error(
      `${localServicesFile} was not found. It is written by codegen — run 'pikku all' and start again.`
    )
  }
  const { createLocalServices } = await loadUserModule(path)
  return createLocalServices
}
