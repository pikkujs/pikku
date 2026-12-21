import { createRequire } from 'node:module'

// Resolve lazily. Importing the manifest statically makes tsc copy it into dist,
// where its package imports point to dist/dist and break every CLI command.
const cliManifest = () =>
  createRequire(import.meta.url)('@pikku/cli/package.json')

export const runtimeDependencies = () => {
  const cli = cliManifest()
  return {
    '@pikku/core': cli.dependencies['@pikku/core'],
    '@pikku/kysely': cli.dependencies['@pikku/kysely'],
    '@pikku/kysely-sqlite': cli.dependencies['@pikku/kysely-sqlite'],
    '@pikku/schema-cfworker': '^0.12.9',
  }
}

/**
 * The minimal functions workspace. Keep its TypeScript config local: the
 * project's tsconfig may already belong to a frontend. Each named server
 * compiles from this same package with its own filter.
 */
export const backendTemplate = (port: number) => {
  const cli = cliManifest()
  return {
    'package.json': {
      name: '@project/functions',
      version: '0.0.1',
      private: true,
      type: 'module',
      scripts: { tsc: 'tsc --noEmit' },
      dependencies: {
        ...runtimeDependencies(),
        '@standard-schema/spec': cli.devDependencies['@standard-schema/spec'],
        kysely: cli.dependencies.kysely,
        zod: cli.dependencies.zod,
      },
      devDependencies: { '@types/node': '^24', typescript: '^7.0.2' },
    },
    'pikku.config.json': { main: true },
    'tsconfig.json': {
      compilerOptions: {
        target: 'ES2022',
        module: 'NodeNext',
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        allowImportingTsExtensions: true,
        types: ['node'],
        paths: {
          '#pikku/*.js': ['./.pikku/*.ts'],
          '#pikku/*': ['./.pikku/*/index.ts'],
        },
      },
      include: ['src', 'test'],
    },
    'src/application-types.d.ts': `import type { CoreConfig, CoreServices, CoreSingletonServices, CoreUserSession } from '@pikku/core/types'
import type { Kysely } from 'kysely'
import type { DB } from '#pikku/db/schema.gen.js'
import type { TypedSecretService } from '#pikku/secrets/pikku-secrets.gen.js'
import type { TypedVariablesService } from '#pikku/variables/pikku-variables.gen.js'

export interface Config extends CoreConfig {
  hostname: string
  port: number
}

export interface UserSession extends CoreUserSession {
  userId: string
}

export interface SingletonServices extends CoreSingletonServices<Config> {
  kysely: Kysely<DB>
  variables: TypedVariablesService
  secrets: TypedSecretService
}

export interface Services extends CoreServices<SingletonServices> {}
`,
    'src/config.ts': `import { pikkuConfig } from '#pikku/setup'

export const createConfig = pikkuConfig(async () => ({
  hostname: '127.0.0.1',
  port: ${port},
  sqliteDb: '.pikku-runtime/dev.db',
}))
`,
    'src/services.ts': `import { pikkuServices, pikkuWireServices } from '#pikku/setup'
import { TypedSecretService } from '#pikku/secrets/pikku-secrets.gen.js'
import { TypedVariablesService } from '#pikku/variables/pikku-variables.gen.js'

export const createSingletonServices = pikkuServices(async (config, existing) => {
  if (!existing?.kysely) throw new Error('The runtime must provide the SQLite connection')
  return {
    config,
    kysely: existing.kysely,
    variables: new TypedVariablesService(existing.variables),
    secrets: new TypedSecretService(existing.secrets),
  }
})

export const createWireServices = pikkuWireServices(async () => ({}))
`,
  }
}
