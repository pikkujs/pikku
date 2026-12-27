import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { commitSetup, type SetupEdit } from './commit-setup.js'
import { projectDeclaresBetterAuth } from './detect-better-auth.js'
import { PikkuCLIConfigError } from './pikku-cli-config-error.js'
import { findMainEntry, projectSourceDirs } from './project-packages.js'

const providers = ['google', 'email-password'] as const
type Provider = (typeof providers)[number]

function authSource(enabled: Provider[]) {
  const options: string[] = []
  if (enabled.includes('email-password')) {
    options.push(
      '    emailAndPassword: { enabled: true, disableSignUp: true },'
    )
  }
  if (enabled.includes('google')) {
    options.push(`    socialProviders: {
      google: {
        ...(await secrets.getSecret('GOOGLE_OAUTH')).reveal(),
        disableSignUp: true,
      },
    },`)
  }
  return `import { betterAuth } from 'better-auth'
import { pikkuBetterAuth } from '#pikku/auth'

export const auth = pikkuBetterAuth(async ({ kysely, secrets }) => {
  return betterAuth({
    secret: (await secrets.getSecret('BETTER_AUTH_SECRET')).reveal(),
    database: { db: kysely, type: 'sqlite' },
    session: { cookieCache: { enabled: true, maxAge: 300 } },
${options.join('\n')}
  })
})
`
}

async function currentProviders(
  root: string,
  file: string
): Promise<Provider[] | null> {
  if (existsSync(file)) {
    const source = await readFile(file, 'utf8')
    const existing = providers.filter((provider) =>
      source.includes(provider === 'google' ? 'google:' : 'emailAndPassword:')
    )
    if (source === authSource(existing)) return existing
  }
  if (await projectDeclaresBetterAuth(root, projectSourceDirs(root)))
    return null
  if (existsSync(file)) {
    throw new PikkuCLIConfigError(
      'Preserve the custom authentication file at ' + file + '.'
    )
  }
  return []
}

export async function enableProjectAuth(root: string, input?: string) {
  const usage =
    'Use --providers google, email-password or google,email-password.'
  if (input !== undefined && typeof input !== 'string')
    throw new PikkuCLIConfigError(usage)
  const requested = input?.split(',').map((p) => p.trim()) ?? []
  if (requested.some((p) => !providers.some((provider) => provider === p))) {
    throw new PikkuCLIConfigError(usage)
  }

  const config = JSON.parse(
    await readFile(join(root, 'pikku.config.json'), 'utf8')
  )
  const pkg = join(root, 'packages/functions')
  const manifest = join(pkg, 'package.json')
  const file = join(pkg, 'src/auth.ts')
  const existing = await currentProviders(root, file)
  if (!existing) {
    if (!requested.length) {
      return { enabled: null, changed: false }
    }
    throw new PikkuCLIConfigError(
      'This project already has custom authentication. Add providers to its existing pikkuBetterAuth definition.'
    )
  }
  if (
    !Object.keys(config.backends ?? {}).length ||
    findMainEntry(root) !== join('packages', 'functions') ||
    !existsSync(manifest) ||
    !existsSync(join(pkg, 'src'))
  ) {
    throw new PikkuCLIConfigError(
      'Auth requires a backend in packages/functions. Run pikku backend new api first.'
    )
  }
  if (config.db?.engine !== 'sqlite') {
    throw new PikkuCLIConfigError('Auth scaffolding requires a SQLite backend.')
  }

  if (!requested.length && !existing.length) {
    throw new PikkuCLIConfigError(usage)
  }
  const enabled = providers.filter(
    (p) => requested.includes(p) || existing.includes(p)
  )
  if (existing.length === enabled.length) {
    return { enabled, changed: false }
  }
  const cli = createRequire(import.meta.url)('@pikku/cli/package.json')
  const original = await readFile(manifest, 'utf8')
  const json = JSON.parse(original)
  const edits: SetupEdit[] = []
  json.dependencies ??= {}
  if (
    !json.dependencies['@pikku/better-auth'] ||
    !json.dependencies['better-auth']
  ) {
    json.dependencies['@pikku/better-auth'] ??=
      cli.dependencies['@pikku/better-auth']
    json.dependencies['better-auth'] ??= cli.peerDependencies['better-auth']
    edits.push({
      path: manifest,
      before: original,
      after: JSON.stringify(json, null, 2) + '\n',
    })
  }
  edits.push({
    path: file,
    before: existing.length ? authSource(existing) : undefined,
    after: authSource(enabled),
  })
  commitSetup(root, edits)
  return { enabled, changed: true }
}
