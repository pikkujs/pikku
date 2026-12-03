import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { execFile } from 'node:child_process'
import { betterAuth } from 'better-auth'
import { loadSqliteRuntime } from '@pikku/migrator-sql/sqlite'
import { createSqliteKysely } from '../../../src/functions/db/sqlite/sqlite-kysely.js'
import {
  findAuthSourceFile,
  loadAuthOptions,
  withoutAuthSchemaCheck,
} from '../../../src/functions/db/better-auth-schema.js'

/**
 * A Better Auth 1.7 plugin starts work in `init` and does not wait for it — the
 * OAuth provider behind `@better-auth/mcp` seeds its `oauthResource` rows that
 * way. While the schema is being read that work has nowhere to go: the database
 * it is handed is a throwaway whose auth tables do not exist yet, and on the
 * SQLite path the handle is closed as soon as the options have been read. The
 * seed then rejects with nothing awaiting it, and the default for an unhandled
 * rejection is to terminate the process — so `pikku db generate` died on
 * `database is not open`, from a write the schema derivation never wanted, in a
 * project whose only offence was configuring MCP.
 *
 * Run in a child process on purpose. The failure being guarded against is the
 * runtime tearing the process down, which a test harness cannot observe from
 * inside the process it would be tearing down — `bun test` tracks rejections
 * itself and fails the case before any listener of ours is consulted. The exit
 * code is the only honest witness.
 */
test('reading the schema survives a plugin whose init rejects with nothing awaiting it', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pikku-auth-schema-'))
  try {
    mkdirSync(join(root, 'src'), { recursive: true })
    writeFileSync(
      join(root, 'src', 'auth.ts'),
      `const PIKKU_BETTER_AUTH = Symbol.for('pikku.betterAuth')
// Marker for the source scan, which looks for pikkuBetterAuth( in the file.
export const auth = Object.assign(
  (_services: unknown) => {
    Promise.reject(new Error('database is not open'))
    return { options: { database: { type: 'sqlite' } } }
  },
  { [PIKKU_BETTER_AUTH]: true }
)
`
    )

    const moduleUrl = resolve(
      import.meta.dirname,
      '../../../src/functions/db/better-auth-schema.ts'
    )
    const script = `
const { loadAuthOptions } = await import(${JSON.stringify(moduleUrl)})
const options = await loadAuthOptions({
  rootDir: ${JSON.stringify(root)},
  sourceDirs: ['src'],
  kysely: {},
  logger: { error: (m) => { console.error(m); process.exit(2) } },
})
if (options?.database?.type !== 'sqlite') {
  console.error('expected the options to come back, got ' + JSON.stringify(options))
  process.exit(3)
}
await new Promise((r) => setTimeout(r, 250))
`
    // Async on purpose: bun's spawnSync can miss a child's exit and spin forever.
    const run = await new Promise<{
      status: number | null
      stdout: string
      stderr: string
    }>((resolve) =>
      execFile(
        process.execPath,
        ['--eval', script],
        { encoding: 'utf8' },
        (error, stdout, stderr) =>
          resolve({
            status: error
              ? typeof error.code === 'number'
                ? error.code
                : null
              : 0,
            stdout,
            stderr,
          })
      )
    )

    assert.equal(
      run.status,
      0,
      `reading the schema exited ${run.status}: ${run.stderr || run.stdout}`
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

/**
 * The other half of the promise the guard makes: it borrows the process's
 * unhandled-rejection handling for the length of one call and gives it back.
 *
 * This one runs in-process, because what it checks is observable from here —
 * the listener list before and after — and it reads the options the way `pikku
 * db generate` does rather than re-describing the path. The factory here does
 * not reject: `bun test` claims a rejection before any listener of ours is
 * consulted, so the swallowing half can only be witnessed by the exit code of
 * the child above. What is left is the borrowing, which is what a host notices.
 */
test("a host's own unhandled-rejection listeners survive the read", async () => {
  const root = mkdtempSync(join(tmpdir(), 'pikku-auth-schema-'))
  const host = () => {}
  process.on('unhandledRejection', host)
  try {
    mkdirSync(join(root, 'src'), { recursive: true })
    writeFileSync(
      join(root, 'src', 'auth.ts'),
      `const PIKKU_BETTER_AUTH = Symbol.for('pikku.betterAuth')
// Marker for the source scan, which looks for pikkuBetterAuth( in the file.
export const auth = Object.assign(
  (_services: unknown) => ({ options: { database: { type: 'sqlite' } } }),
  { [PIKKU_BETTER_AUTH]: true }
)
`
    )

    const options = await loadAuthOptions({
      rootDir: root,
      sourceDirs: ['src'],
      kysely: {} as never,
      logger: { error: () => {} } as never,
    })

    assert.equal(
      (options as { database?: { type?: string } })?.database?.type,
      'sqlite'
    )
    assert.ok(
      process.listeners('unhandledRejection').includes(host),
      'the listener the host had before the call is gone after it'
    )
  } finally {
    process.off('unhandledRejection', host)
    rmSync(root, { recursive: true, force: true })
  }
})

async function errorsLoggedBuildingAuthOn(
  wrap: boolean,
  use?: (auth: any) => Promise<unknown>
) {
  const runtime = await loadSqliteRuntime()
  const db = runtime.open(':memory:')
  const kysely = createSqliteKysely({ db, camelCase: true })
  const errors: string[] = []
  const auth = betterAuth({
    secret: 'x'.repeat(40),
    baseURL: 'http://localhost',
    database: {
      db: wrap ? withoutAuthSchemaCheck(kysely) : kysely,
      type: 'sqlite',
    },
    logger: {
      log: (level, message) => level === 'error' && errors.push(message),
    },
  })
  await auth.$context
  await use?.(auth)
  await new Promise((resolve) => setTimeout(resolve, 50))
  await kysely.destroy()
  return errors
}

test('an empty scratch database fails the Better Auth schema check on first use', async () => {
  await errorsLoggedBuildingAuthOn(false, (auth) =>
    assert.rejects(
      auth.api.getSession({ headers: new Headers() }),
      /schema mismatch/i
    )
  )
})

test('the schema-only kysely keeps that check from firing', async () => {
  assert.deepEqual(await errorsLoggedBuildingAuthOn(true), [])
})

/**
 * The auth factory reads the project's `createConfig` through `services.config`.
 * A project is its own directory (`.`) or a base package, so the file is
 * `src/config.ts` under one of those, not under a `src` entry of the config.
 */
test('the auth factory gets the createConfig of an ordinary project and of a base', async () => {
  const cases: [string, string[]][] = [
    ['', ['.']],
    ['packages/app/', ['.', 'packages/app']],
  ]
  for (const [prefix, sourceDirs] of cases) {
    const root = mkdtempSync(join(tmpdir(), 'pikku-auth-config-'))
    try {
      mkdirSync(join(root, prefix, 'src'), { recursive: true })
      writeFileSync(
        join(root, prefix, 'src', 'config.ts'),
        `export const createConfig = async () => ({ appName: 'found' })\n`
      )
      writeFileSync(
        join(root, prefix, 'src', 'auth.ts'),
        `const PIKKU_BETTER_AUTH = Symbol.for('pikku.betterAuth')
// Marker for the source scan, which looks for pikkuBetterAuth( in the file.
export const auth = Object.assign(
  (services: { config?: { appName?: string } }) => ({
    options: { database: { type: 'sqlite' }, appName: services.config?.appName },
  }),
  { [PIKKU_BETTER_AUTH]: true }
)
`
      )
      const options = await loadAuthOptions({
        rootDir: root,
        sourceDirs,
        kysely: {} as never,
        logger: { error() {} },
      })
      assert.equal(options?.appName, 'found', sourceDirs.join(','))
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }
})

test("the auth source is the base's, not one in an addon, a test file or a dot-directory", async () => {
  const root = mkdtempSync(join(tmpdir(), 'pikku-auth-find-'))
  const call = 'export const auth = pikkuBetterAuth({})\n'
  const put = (file: string, text: string) => {
    mkdirSync(join(root, file, '..'), { recursive: true })
    writeFileSync(join(root, file), text)
  }
  try {
    put('packages/app/pikku.config.json', '{}')
    put('packages/app/src/auth.ts', call)
    put('packages/billing/pikku.config.json', '{}')
    put('packages/billing/src/auth.ts', call)
    put('.worktrees/x/auth.ts', call)
    put('src/auth.test.ts', call)
    assert.equal(
      await findAuthSourceFile(root, ['.', 'packages/app']),
      join(root, 'packages/app/src/auth.ts')
    )
    rmSync(join(root, 'packages/app/src/auth.ts'))
    assert.equal(await findAuthSourceFile(root, ['.', 'packages/app']), null)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
