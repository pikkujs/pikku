/**
 * Verifies the diagnostic-severity build gate end-to-end through the real CLI.
 *
 * PKU910 (a sessionless function exposing a Private-classified field) is emitted
 * at `error` severity. The data-classification scan is opt-in (it forces
 * expensive return-type inference on every function), so every run here passes
 * `--security` to enable it. With the scan on, the gate still only fails on
 * `critical`, so `pikku all --security` must exit 0 (the dev server keeps
 * starting) while printing the finding. Adding `--fail-on-error` (e.g. at
 * deploy) must turn the same finding into a non-zero exit so leaks become
 * blocking-with-a-recommendation.
 *
 * The temp project is created *inside the repo tree* so `@pikku/core` resolves
 * via upward node_modules traversal — a bare /tmp project cannot resolve the
 * `pikkuSessionlessFunc` import and the inspector would never see the function.
 */

import { mkdtemp, mkdir, writeFile, rm } from 'fs/promises'
import { join } from 'path'
import { spawnSync } from 'child_process'
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

const PIKKU_BIN = join(
  import.meta.dirname!,
  '../../../../packages/cli/dist/bin/pikku.js'
)

// Created under the verifier package so @pikku/core (hoisted to the repo-root
// node_modules) is resolvable from the scaffolded project.
const TMP_PARENT = join(import.meta.dirname!, '..', '..')

function runPikkuAll(
  dir: string,
  extraArgs: string[] = []
): { exitCode: number; output: string } {
  // The classification scan is opt-in; --security turns it on for every run.
  const res = spawnSync(
    'node',
    [PIKKU_BIN, 'all', '--security', ...extraArgs],
    {
      cwd: dir,
      timeout: 60_000,
      encoding: 'utf8',
    }
  )
  return {
    exitCode: res.status ?? 1,
    output: (res.stdout ?? '') + (res.stderr ?? ''),
  }
}

// Inline brand types mirror what `pikku db migrate` emits, so the inspector
// sees the structural Private<T> brand without needing the generated schema.
const BRAND_TYPES = `
type Private<T> = T & { readonly __classification__?: 'private' }
`

// A complete-enough project: `pikku all` runs checkRequiredTypes (config +
// service factories + session/service types) *before* the diagnostic gate, so
// a bare functions file aborts early. Factories are typed with the explicit
// @pikku/core factory types (no generated #pikku wrappers needed).
const SERVICES_SRC = `
import type {
  CoreConfig,
  CoreSingletonServices,
  CoreServices,
  CoreUserSession,
  CreateConfig,
  CreateSingletonServices,
  CreateWireServices,
} from '@pikku/core/types'
import {
  ConsoleLogger,
  LocalVariablesService,
  LocalSecretService,
} from '@pikku/core/services'

export interface Config extends CoreConfig {}
export interface UserSession extends CoreUserSession {}
export interface SingletonServices extends CoreSingletonServices<Config> {}
export interface Services extends CoreServices<SingletonServices> {}

export const createConfig: CreateConfig<Config> = async () => ({})

export const createSingletonServices: CreateSingletonServices<
  Config,
  SingletonServices
> = async (config) => {
  const variables = new LocalVariablesService()
  return {
    config,
    logger: new ConsoleLogger(),
    variables,
    secrets: new LocalSecretService(variables),
    schema: {} as any,
  }
}

export const createWireServices: CreateWireServices<
  SingletonServices,
  Services,
  UserSession
> = async () => ({})
`

async function createProject(functionSource: string): Promise<string> {
  const dir = await mkdtemp(join(TMP_PARENT, '.tmp-pii-gate-'))
  await writeFile(
    join(dir, 'package.json'),
    JSON.stringify({
      type: 'module',
      dependencies: { '@pikku/core': '*', zod: '^4' },
    })
  )
  await writeFile(
    join(dir, 'pikku.config.json'),
    JSON.stringify({
      tsconfig: './tsconfig.json',
      backends: { api: { filter: {} } },
    })
  )
  await writeFile(
    join(dir, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        target: 'ES2022',
        module: 'NodeNext',
        moduleResolution: 'NodeNext',
        strict: true,
        skipLibCheck: true,
        noEmit: true,
      },
      include: ['src', '.pikku'],
    })
  )
  await mkdir(join(dir, 'src'), { recursive: true })
  await writeFile(join(dir, 'src', 'services.ts'), SERVICES_SRC)
  await writeFile(join(dir, 'src', 'funcs.ts'), functionSource)
  return dir
}

const LEAKY_FUNC = `
${BRAND_TYPES}
import { pikkuSessionlessFunc } from '@pikku/core'
export const getUser = pikkuSessionlessFunc({
  func: async () => {
    const email = 'test@example.com' as Private<string>
    return { id: 1, email }
  }
})
`

// Wired, so the clean project carries no PKU563 (an unused function is an
// error diagnostic, which --fail-on-error blocks on too).
const CLEAN_FUNC = `
import { pikkuSessionlessFunc } from '@pikku/core'
import { wireHTTP } from '@pikku/core/http'
export const getStatus = pikkuSessionlessFunc({
  func: async () => ({ id: 1, status: 'active' })
})
wireHTTP({ route: '/status', method: 'get', auth: false, func: getStatus })
`

describe('diagnostic severity build gate — PKU910 (error severity)', () => {
  test('pikku all exits 0 on a private leak by default (prints but does not block)', async (t) => {
    const dir = await createProject(LEAKY_FUNC)
    t.after(() => rm(dir, { recursive: true, force: true }))

    const { exitCode, output } = runPikkuAll(dir)
    assert.equal(
      exitCode,
      0,
      `expected exit 0 (error severity is non-blocking by default):\n${output}`
    )
    assert.match(
      output,
      /PKU910/,
      'the leak should still be printed even though it does not block'
    )
  })

  test('pikku all --fail-on-error exits non-zero on the same private leak', async (t) => {
    const dir = await createProject(LEAKY_FUNC)
    t.after(() => rm(dir, { recursive: true, force: true }))

    const { exitCode, output } = runPikkuAll(dir, ['--fail-on-error'])
    assert.notEqual(
      exitCode,
      0,
      `expected non-zero exit under --fail-on-error:\n${output}`
    )
    assert.match(output, /PKU910/)
  })

  test('pikku all --fail-on-error exits 0 when there is no leak (no false positive)', async (t) => {
    const dir = await createProject(CLEAN_FUNC)
    t.after(() => rm(dir, { recursive: true, force: true }))

    const { exitCode, output } = runPikkuAll(dir, ['--fail-on-error'])
    assert.equal(
      exitCode,
      0,
      `clean project must pass even under --fail-on-error:\n${output}`
    )
    assert.doesNotMatch(output, /PKU910/)
  })
})
