import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { PikkuError } from '@pikku/core/errors'
import { isPathSpecifier } from './platform-services-option.js'

/**
 * A `--providerModules` that cannot be used. A PikkuError, so the runner prints
 * the message without a stack trace.
 */
export class PikkuProviderModulesOptionError extends PikkuError {}

const NAME = /^[A-Za-z][A-Za-z0-9_-]*$/

/** Splits `name=module` at the first `=`: a module path may itself contain one. */
export const splitProviderModule = (
  spec: string
): { name: string; module: string } => {
  const at = spec.indexOf('=')
  const name = at < 0 ? '' : spec.slice(0, at)
  const module = at < 0 ? '' : spec.slice(at + 1)
  if (!NAME.test(name) || !module) {
    throw new PikkuProviderModulesOptionError(
      `--providerModules '${spec}' must be <provider>=<package or path>, for example cloudflare=/opt/host/deploy-cloudflare/dist/index.js.`
    )
  }
  return { name, module }
}

/**
 * The `--providerModules` options as the provider map they overlay on
 * `deploy.providers`: a path is read from `rootDir`, a package is resolved from
 * the project by the provider loader.
 */
export const resolveProviderModules = (
  specs: readonly string[] | undefined,
  rootDir: string
): Record<string, string> => {
  const modules: Record<string, string> = {}
  for (const spec of specs ?? []) {
    const { name, module } = splitProviderModule(spec)
    if (name in modules) {
      throw new PikkuProviderModulesOptionError(
        `--providerModules names '${name}' twice.`
      )
    }
    if (!isPathSpecifier(module)) {
      modules[name] = module
      continue
    }
    const path = resolve(rootDir, module)
    if (!existsSync(path)) {
      throw new PikkuProviderModulesOptionError(
        `--providerModules ${name}=${module}: ${path} does not exist.`
      )
    }
    modules[name] = path
  }
  return modules
}
