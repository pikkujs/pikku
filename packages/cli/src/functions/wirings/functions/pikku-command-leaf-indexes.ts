import { pikkuSessionlessFunc } from '#pikku/function'
import { existsSync } from 'fs'
import { readdir, rm } from 'fs/promises'
import { basename, dirname, join } from 'path'
import { writeFileInDir } from '../../../utils/file-writer.js'
import { logCommandInfoAndTime } from '../../../middleware/log-command-info-and-time.js'
import { serializeLeafIndex } from './serialize-leaf-index.js'
import { ensureDbLeaf } from '../../db/db-leaf.js'

/**
 * The entry files a wiring's leaf is reached by. An addon never generates
 * the wiring leaves, so those indexes are simply absent and `#pikku/http`
 * fails to resolve rather than resolving to a module missing the export.
 *
 * Most leaves have a single entry. `secrets` and `variables` split their definer
 * from their typed-service map across two generated files, `auth` pairs its
 * always-written permission surface with a better-auth wrapper only some
 * projects have, and `setup` holds the application's definers or the addon's —
 * a project being only ever one kind — so each entry is listed and the index
 * re-exports whichever of them the project actually generated.
 */
export const leafEntries = [
  ['function', ['functionTypesFile']],
  ['middleware', ['middlewareTypesFile']],
  ['setup', ['setupTypesFile', 'addonSetupTypesFile']],
  ['error', ['errorTypesFile']],
  ['http', ['httpTypesFile']],
  ['channel', ['channelsTypesFile']],
  ['messaging', ['messagingTypesFile']],
  ['trigger', ['triggersTypesFile']],
  ['scheduler', ['schedulersTypesFile']],
  ['queue', ['queueTypesFile']],
  ['workflow', ['workflowTypesFile']],
  ['scenarios', ['scenarioTypesFile']],
  ['mcp', ['mcpTypesFile']],
  ['agent', ['agentTypesFile']],
  ['attention', ['attentionTypesFile']],
  ['check', ['checkTypesFile']],
  ['cli', ['cliTypesFile']],
  ['addon', ['addonTypesFile']],
  ['secrets', ['secretTypesFile', 'secretsFile']],
  ['credentials', ['credentialsFile']],
  ['keypairs', ['keyPairTypesFile', 'keyPairsFile']],
  ['scopes', ['scopeTypesFile', 'flagsFile', 'virtualUsersFile']],
  ['analytics', ['analyticsTypesFile']],
  ['utils', ['utilsTypesFile']],
  ['variables', ['variableTypesFile', 'variablesFile']],
  ['caches', ['cachesFile']],
  ['auth', ['authGuardsFile', 'authTypesFile']],
  ['screens', ['pluginTypesFile']],
] as const

/**
 * Leaves whose entire content is a wiring an addon has no registry to reach, or
 * the application's own merged singleton services (`service`),
 * so the addon half of the leaf would export nothing at all. They are named rather
 * than inferred from what is on disk: a project that used to be an application
 * still has the files an earlier run wrote, which would otherwise keep the leaf
 * looking alive to `existsSync` forever.
 */
const ADDON_RETIRED_LEAVES = new Set(['queue', 'scheduler', 'messaging'])

export const pikkuLeafIndexes = pikkuSessionlessFunc<void, void>({
  func: async ({ logger, config }) => {
    const written = new Set<string>()
    const retired: string[] = []

    for (const [leaf, keys] of leafEntries) {
      const entryFiles =
        config.addon && ADDON_RETIRED_LEAVES.has(leaf)
          ? []
          : keys
              .map((key) => config[key])
              .filter((entryFile): entryFile is string =>
                Boolean(entryFile && existsSync(entryFile))
              )
      if (entryFiles.length === 0) {
        // A leaf this project stopped generating — the wiring leaves an addon
        // never gets, most often. Its directory is still full of the files an
        // earlier run wrote, and tsc compiles every file in the output tree
        // whether a barrel re-exports it or not, so they have to go with it.
        retired.push(...keys.map((key) => config[key]).filter(Boolean))
        continue
      }

      const indexFile = join(dirname(entryFiles[0]!), 'index.ts')
      const entryImportPaths = entryFiles
        .filter((entryFile) => entryFile !== indexFile)
        .map((entryFile) => `./${basename(entryFile).replace(/\.ts$/, '.js')}`)
      if (entryImportPaths.length === 0) continue

      await writeFileInDir(
        logger,
        indexFile,
        serializeLeafIndex(leaf, entryImportPaths)
      )
      written.add(indexFile)
    }

    // `#pikku/db` forwards `@pikku/core/db` and depends on nothing generated.
    // It is also written before `db/tables.ts` is loaded, so this only keeps
    // the sweep below from removing an index it did not write.
    written.add(ensureDbLeaf(config.outDir))

    // This command owns the leaf surface outright. An index it did not write is
    // one whose entry file is gone — a wiring the project stopped generating,
    // or a directory that was never a leaf — and left in place it keeps
    // `#pikku/<name>` resolving to a module that no longer compiles.
    const outDirEntries = existsSync(config.outDir)
      ? await readdir(config.outDir, { withFileTypes: true })
      : []
    for (const entry of outDirEntries) {
      if (!entry.isDirectory()) continue
      const indexFile = join(config.outDir, entry.name, 'index.ts')
      if (written.has(indexFile) || !existsSync(indexFile)) continue
      await rm(indexFile, { force: true })
    }

    for (const entryFile of retired) {
      await rm(entryFile, { force: true })
      await rm(join(dirname(entryFile), 'index.ts'), { force: true })
    }

    // Earlier CLIs generated a separate leaf. TypeScript still compiles its
    // obsolete imports after the source migration unless we retire the files.
    for (const file of [
      'pikku-gateway-types.gen.ts',
      'pikku-gateway-wirings.gen.ts',
      'pikku-gateway-wirings-meta.gen.ts',
      'pikku-gateway-wirings-meta.gen.json',
    ]) {
      await rm(join(config.outDir, 'gateway', file), { force: true })
    }

    // `console/pikku-node-types.gen.ts` held only `NodeCategory` and
    // `NodeRPCName`, which nothing derived from. A project generated before it
    // was dropped still has the file, and tsc compiles every file in the output
    // tree whether anything re-exports it or not.
    await rm(join(config.outDir, 'console', 'pikku-node-types.gen.ts'), {
      force: true,
    })

    // `defineCredential` moved to the auth leaf, next to the permissions and
    // auth gates it is declared alongside. A project generated before the move
    // still has the file, and tsc compiles every file in the output tree.
    await rm(
      join(config.outDir, 'credentials', 'pikku-credential-types.gen.ts'),
      { force: true }
    )

    // The re-export hub every leaf now replaces. A project generated before the
    // split still has it, and it would keep resolving `#pikku` while pulling in
    // every wiring's core dependencies.
    await rm(join(config.outDir, 'pikku-types.gen.ts'), { force: true })
  },
  middleware: [
    logCommandInfoAndTime({
      commandStart: 'Creating leaf subpath entries',
      commandEnd: 'Created leaf subpath entries',
    }),
  ],
})
