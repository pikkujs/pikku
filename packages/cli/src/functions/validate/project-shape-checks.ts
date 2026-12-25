import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { readJsonSafe } from './read-safe.js'
import type { SharedFnPkg, SharedPikkuConfig } from './shared-checks.js'
import type { ValidateFinding } from './virtual-user-checks.js'
import { findMainEntry } from '../../utils/project-packages.js'

/**
 * What a project is missing: its config, its packages, their folders and the
 * dependencies the generated code imports. `pikku all` runs these.
 */
export async function runProjectShapeChecks(
  root: string,
  platform = false
): Promise<ValidateFinding[]> {
  const findings: ValidateFinding[] = []
  const lines = (...parts: string[]): string => parts.join('\n')
  const e = (id: string, message: string, path: string, fixHint: string) => {
    findings.push({ id, severity: 'error', message, path, fixHint })
  }
  const w = (id: string, message: string, path: string, fixHint: string) => {
    findings.push({ id, severity: 'warn', message, path, fixHint })
  }
  const info = (id: string, message: string, path: string, fixHint: string) => {
    findings.push({ id, severity: 'info', message, path, fixHint })
  }

  // ── pikku.config.json ──────────────────────────────────────────────────
  const pikkuConfigPath = join(root, 'pikku.config.json')
  const pikkuConfig = await readJsonSafe<SharedPikkuConfig>(pikkuConfigPath)
  if (!pikkuConfig) {
    e(
      'pikku-config-missing',
      'pikku.config.json not found at project root',
      pikkuConfigPath,
      lines(
        'Create `pikku.config.json` at the repo root.',
        'Minimum useful shape:',
        '{',
        '  "backends": { "api": { "filter": {} } }',
        '}'
      )
    )
  } else {
    if (!pikkuConfig.clientFiles) {
      info(
        'pikku-config-no-client-files',
        'pikku.config.json missing "clientFiles" — frontend glue files will not be written',
        pikkuConfigPath,
        lines(
          'Generated clients need no config: each backend gets its SDK at `.pikku/sdk/<backend>/exposed/`.',
          'Add a `clientFiles` block only for frontend glue (rpcFile, nextBackendFile, tanstackStartFile).'
        )
      )
    }
  }

  // ── root package.json ──────────────────────────────────────────────────
  type RootPkg = {
    workspaces?: unknown
    scripts?: Record<string, string>
    dependencies?: Record<string, string>
    devDependencies?: Record<string, string>
  }
  const rootPkgPath = join(root, 'package.json')
  const rootPkg = await readJsonSafe<RootPkg>(rootPkgPath)
  if (!rootPkg) {
    e(
      'root-package-missing',
      'root package.json not found',
      rootPkgPath,
      'Create a root package.json with workspaces: {"workspaces": ["packages/*", "apps/*"]}'
    )
  } else {
    const allDeps = { ...rootPkg.dependencies, ...rootPkg.devDependencies }
    if (!allDeps['@pikku/core']) {
      e(
        'missing-core',
        '@pikku/core not in dependencies',
        rootPkgPath,
        'Add "@pikku/core" to dependencies'
      )
    }

    // Vendor tgz presence — only file: deps that reference a vendor/ path.
    for (const [pkg, spec] of Object.entries(allDeps)) {
      if (typeof spec !== 'string' || !spec.startsWith('file:')) continue
      const relPath = spec.slice(5)
      if (!relPath.includes('vendor')) continue
      const absPath = join(root, relPath)
      if (!existsSync(absPath)) {
        w(
          `vendor-missing-${pkg.replace(/[@/]/g, '-')}`,
          `Vendor file missing for ${pkg}: ${relPath}`,
          absPath,
          `Run \`pikku pack\` in the pikku source repo and copy the output to ${relPath}`
        )
      }
    }
  }

  // ── the main package ───────────────────────────────────────────────────
  const fnDir = join(
    root,
    findMainEntry(root) ?? (platform ? '.' : 'packages/functions')
  )
  const fnPkgPath = join(fnDir, 'package.json')
  if (existsSync(fnDir)) {
    const fnPkg = await readJsonSafe<SharedFnPkg>(fnPkgPath)
    if (fnPkg) {
      if (fnPkg.type !== 'module') {
        w(
          'functions-pkg-no-esm',
          'packages/functions/package.json is missing "type": "module"',
          fnPkgPath,
          'Add "type": "module" to packages/functions/package.json'
        )
      }

      // zod v4 must be installed in the functions package: pikku's generated
      // schemas and the auth scaffold (auth-secrets.gen.ts) both `import { z }
      // from 'zod'`, so a missing/old zod fails codegen (PKU489) or type-checks.
      const fnDeps = { ...fnPkg.dependencies, ...fnPkg.devDependencies }
      const zodRange = fnDeps.zod
      const zodMajor = zodRange?.match(/(\d+)/)?.[1]
      if (!zodRange) {
        e(
          'functions-missing-zod',
          'packages/functions/package.json does not declare "zod" — pikku schemas and the generated auth scaffold import it',
          fnPkgPath,
          'Add "zod": "^4" to packages/functions dependencies'
        )
      } else if (zodMajor !== '4') {
        e(
          'functions-zod-not-v4',
          `packages/functions requires zod v4 but found "${zodRange}"`,
          fnPkgPath,
          'Set "zod": "^4" in packages/functions dependencies'
        )
      }
    }
  }

  // ── folders ────────────────────────────────────────────────────────────
  if (existsSync(fnDir)) {
    if (!existsSync(join(fnDir, 'src', 'functions'))) {
      info(
        'functions-dir-missing',
        'packages/functions/src/functions/ not found',
        join(fnDir, 'src', 'functions'),
        'Create src/functions/ to hold pikkuSessionlessFunc definitions (one function per file)'
      )
    }
    if (!existsSync(join(fnDir, 'src', 'wirings'))) {
      info(
        'wirings-dir-missing',
        'packages/functions/src/wirings/ not found',
        join(fnDir, 'src', 'wirings'),
        'Create src/wirings/ for transport bindings such as *.http.ts or *.queue.ts'
      )
    }
    if (!existsSync(join(fnDir, 'src', 'config.ts'))) {
      info(
        'config-missing',
        'packages/functions/src/config.ts not found',
        join(fnDir, 'src', 'config.ts'),
        'Create src/config.ts and export your workspace config factory'
      )
    }
  }

  const sdkDir = join(root, 'packages', 'functions-sdk')
  if (!existsSync(sdkDir)) {
    info(
      'functions-sdk-missing',
      'packages/functions-sdk/ not found — generated RPC client and React Query hooks will not be available',
      sdkDir,
      'Create packages/functions-sdk/ as a workspace with src/pikku/ as the generated output root; the generated clients are written to .pikku/sdk/<backend>/exposed/'
    )
  }

  return findings
}
