import chalk from 'chalk'
import fs from 'fs'
import path from 'path'

const blockedMergeKeys = new Set(['__proto__', 'prototype', 'constructor'])

export function deepMerge(target: any, source: any) {
  if (!target || typeof target !== 'object') return source
  if (!source || typeof source !== 'object') return target

  Object.keys(source).forEach((key) => {
    if (blockedMergeKeys.has(key)) {
      return
    }

    const sourceValue = source[key]
    if (
      sourceValue &&
      typeof sourceValue === 'object' &&
      !Array.isArray(sourceValue)
    ) {
      if (
        !Object.hasOwn(target, key) ||
        !target[key] ||
        typeof target[key] !== 'object'
      ) {
        target[key] = {}
      }
      deepMerge(target[key], sourceValue)
    } else {
      target[key] = sourceValue
    }
  })

  return target
}

export const lazymkdir = async (path: string) => {
  try {
    await fs.mkdirSync(path, { recursive: true })
  } catch {
    // Already exists so ignore
  }
}
/**
 * Moves files from srcDir into destDir, then deletes srcDir.
 */
export function mergeDirectories(srcDir: string, destDir: string): void {
  if (!fs.existsSync(srcDir)) return

  fs.readdirSync(srcDir).forEach((file) => {
    const srcPath = path.join(srcDir, file)
    const destPath = path.join(destDir, file)

    if (fs.statSync(srcPath).isDirectory()) {
      fs.mkdirSync(destPath, { recursive: true })
      mergeDirectories(srcPath, destPath)
    } else {
      fs.renameSync(srcPath, destPath)
    }
  })

  fs.rmSync(srcDir, { recursive: true })
}

/**
 * Merges JSON files (package.json, pikku.config.json) by combining properties.
 */
export function mergeJsonFiles(
  sourcePaths: string[],
  targetPath: string,
  fileName: string
): void {
  let mergedData: Record<string, any> = {}

  // Read all JSON files in the target directory
  for (const sourcePath of sourcePaths) {
    const filePath = path.join(sourcePath, fileName)
    if (fs.existsSync(filePath)) {
      const fileContent = JSON.parse(fs.readFileSync(filePath, 'utf-8'))
      mergedData = deepMerge(mergedData, fileContent)
      fs.unlinkSync(path.join(sourcePath, fileName))
    }
  }

  // Write merged JSON back
  fs.writeFileSync(
    path.join(targetPath, fileName),
    JSON.stringify(mergedData, null, 2)
  )
}

/**
 * Replaces all occurrences of '../functions' with './' in all project files.
 */
export function replaceFunctionReferences(targetPath: string): void {
  // The CLI always writes generated files to `.pikku` beside pikku.config.json.
  const pikkuDir = '.pikku'

  const toImportPath = (fromFilePath: string, toPath: string): string => {
    let relativePath = path.relative(path.dirname(fromFilePath), toPath)
    relativePath = relativePath.replaceAll(path.sep, '/')
    if (!relativePath.startsWith('./') && !relativePath.startsWith('../')) {
      relativePath = `./${relativePath}`
    }
    return relativePath
  }

  const replaceInFile = (filePath: string): void => {
    let content = fs.readFileSync(filePath, 'utf-8')

    const srcImportPath = `${toImportPath(filePath, path.join(targetPath, 'src'))}/`
    const pikkuImportPath = `${toImportPath(filePath, path.join(targetPath, pikkuDir))}/`
    const typesImportPath = `${toImportPath(filePath, path.join(targetPath, 'types'))}/`
    const runTestsImportPath = toImportPath(
      filePath,
      path.join(targetPath, 'run-tests.sh')
    )

    const updatedContent = content
      .replaceAll(/(?:\.\.\/)+functions\/src\//g, srcImportPath)
      .replaceAll(/(?:\.\.\/)+functions\/\.pikku\//g, pikkuImportPath)
      .replaceAll(/(?:\.\.\/)+functions\/types\//g, typesImportPath)
      .replaceAll(/(?:\.\.\/)+functions\/run-tests\.sh/g, runTestsImportPath)
      .replaceAll('/.pikku', `/${pikkuDir}`)

    fs.writeFileSync(filePath, updatedContent)
  }

  const scanAndReplace = (dir: string): void => {
    fs.readdirSync(dir).forEach((file) => {
      const fullPath = path.join(dir, file)
      if (fs.statSync(fullPath).isDirectory()) {
        scanAndReplace(fullPath)
      } else {
        replaceInFile(fullPath)
      }
    })
  }

  scanAndReplace(targetPath)
}

/**
 * Cleans up the tsconfig.json file
 */
export function cleanTSConfig(targetPath: string): void {
  const pikkuDir = '.pikku'

  const tsconfigFile = path.join(targetPath, 'tsconfig.json')
  const tsconfig = JSON.parse(fs.readFileSync(tsconfigFile, 'utf-8'))
  delete tsconfig.extends
  tsconfig.includes?.push(`${pikkuDir}/**/*`)
  if (tsconfig.files?.length === 0) {
    delete tsconfig.files
  }
  fs.writeFileSync(tsconfigFile, JSON.stringify(tsconfig, null, 2))
}

export function removeFunctionsOnlyFiles(targetPath: string): void {
  fs.rmSync(path.join(targetPath, 'scripts'), { recursive: true, force: true })
}

/**
 * Cleans up the pikku.config.json file and removes config options for unsupported features
 */
export function cleanPikkuConfig(
  targetPath: string,
  supportedFeatures: string[]
): void {
  const pikkuConfigFile = path.join(targetPath, 'pikku.config.json')
  const pikkuConfig = JSON.parse(fs.readFileSync(pikkuConfigFile, 'utf-8'))

  delete pikkuConfig.extends

  // A recipe in the monorepo points rootDir and tsconfig at the shared
  // ../functions project. A scaffolded copy has no ../functions beside it, so
  // codegen would scan a directory that does not exist (and the scaffold checks
  // would report no pikkuBetterAuth(...) in a project that has one). The copy
  // carries those sources itself, so the project root is the project.
  const sharedFunctions = /^(?:\.\.\/)+functions\/?$/
  if (
    typeof pikkuConfig.rootDir === 'string' &&
    sharedFunctions.test(pikkuConfig.rootDir)
  ) {
    delete pikkuConfig.rootDir
  }
  if (
    typeof pikkuConfig.tsconfig === 'string' &&
    /^(?:\.\.\/)+functions\/tsconfig\.json$/.test(pikkuConfig.tsconfig)
  ) {
    pikkuConfig.tsconfig = './tsconfig.json'
  }

  // We remove addons as we can't yet test them
  delete pikkuConfig.addons

  fs.writeFileSync(pikkuConfigFile, JSON.stringify(pikkuConfig, null, 2))
}

/**
 * Applies changes to wranger
 *
 * The `compatibility_date` is deliberately left as the template pinned it. It
 * used to be stamped with today's date, which cannot work: a compatibility date
 * is only honoured by a workerd that already knows about it, and every released
 * workerd lags the calendar by days ("This Worker requires compatibility date
 * X, but the newest date supported by this server binary is X-1"). So a freshly
 * scaffolded project could not `wrangler dev` on the day it was created. Bumping
 * it is a deliberate act — the same reason @pikku/deploy-cloudflare pins its own
 * COMPAT_DATE rather than computing one.
 */
export function wranglerChanges(targetPath: string, appName: string): void {
  const wranglerFilePath = path.join(targetPath, 'wrangler.toml')

  if (!fs.existsSync(wranglerFilePath)) return

  let wranglerConfig = fs.readFileSync(wranglerFilePath, 'utf-8')
  wranglerConfig = wranglerConfig
    .replace('pikku-cloudflare-workers', appName)
    .replace('pikku-cloudflare-websockets', appName)
  fs.writeFileSync(wranglerFilePath, wranglerConfig)

  console.log(chalk.green('⚙️ Updated wrangler config...'))
}

/**
 * Applies changes to wranger
 */
export function serverlessChanges(targetPath: string, appName: string): void {
  const serverlessFilePath = path.join(targetPath, 'serverless.yml')

  if (!fs.existsSync(serverlessFilePath)) return

  // Updating compmatability_date
  let serverlessConfigString = fs.readFileSync(serverlessFilePath, 'utf-8')
  serverlessConfigString = serverlessConfigString
    .replace('service: pikku-serverless-example', `service: ${appName}`)
    .replace('service: pikku-serverless-ws-example', `service: ${appName}`)
    .replace(
      'arn:aws:iam::014498637088:policy/PikkuServerlessDB',
      'arn:aws:iam::<account_id>:policy/<database-policy>'
    )
  fs.writeFileSync(serverlessFilePath, serverlessConfigString)

  console.log(chalk.green('⚙️ Updated serverless config...'))
}

/**
 * Maps file patterns to feature types for filtering.
 * Used for files in src/functions/ and src/wirings/ directories.
 */
const FILE_FEATURE_MAPPING = {
  'agent.': ['http'],
  'auth.': ['http', 'channel'],
  'channel.': ['channel'],
  'mcp.': ['mcp'],
  'queue.': ['queue'],
  'scheduled.': ['scheduled'],
  'sse.': ['sse'],
  'todos.': ['http', 'mcp', 'cli', 'channel'],
  'workflow.': ['workflows'],
  'graph.': ['workflows'],
  'flow.': ['workflows'],
  'cli.': ['cli'],
  'mesh-rpc.': ['mesh-rpc'],
} as const

/**
 * Maps client file names to feature types for filtering
 */
const CLIENT_FEATURE_MAPPING = {
  'agent-http.ts': ['http'],
  'agent-sse.ts': ['sse'],
  'cli-raw.ts': ['cli'],
  'http-fetch.ts': ['http'],
  'http-sse.ts': ['sse'],
  'rpc.ts': ['addon'],
  'websocket.ts': ['channel'],
  'workflow.ts': ['workflows'],
} as const

/**
 * Filters files in functionsPath based on supported features.
 * Handles the new folder structure: src/functions/, src/wirings/, src/services/
 */
export function filterFilesByFeatures(
  functionsPath: string,
  supportedFeatures: string[]
): void {
  const srcPath = path.join(functionsPath, 'src')
  const clientPath = path.join(functionsPath, 'client')

  const filesToRemove: string[] = []

  /**
   * Check if a file should be kept based on its name and supported features
   */
  const shouldKeepFile = (file: string): boolean => {
    // Check if the file matches any pattern for supported features
    for (const [pattern, features] of Object.entries(FILE_FEATURE_MAPPING)) {
      if (file.includes(pattern)) {
        // Check if any of the file's features are supported
        return features.some((feature) => supportedFeatures.includes(feature))
      }
    }
    // Keep files that don't match any pattern (like schemas.ts, store.service.ts)
    return true
  }

  /**
   * Filter files in a directory
   */
  const filterDirectory = (dirPath: string): void => {
    if (!fs.existsSync(dirPath)) return

    fs.readdirSync(dirPath).forEach((file) => {
      const filePath = path.join(dirPath, file)
      if (fs.statSync(filePath).isFile()) {
        if (!shouldKeepFile(file)) {
          filesToRemove.push(filePath)
        }
      }
    })
  }

  // Filter src/functions/ directory
  filterDirectory(path.join(srcPath, 'functions'))

  // Filter src/wirings/ directory
  filterDirectory(path.join(srcPath, 'wirings'))

  // Filter client directory files
  if (fs.existsSync(clientPath)) {
    fs.readdirSync(clientPath).forEach((file) => {
      const filePath = path.join(clientPath, file)
      if (fs.statSync(filePath).isFile()) {
        let shouldKeep = false

        // Check if the client file matches supported features
        for (const [clientFile, features] of Object.entries(
          CLIENT_FEATURE_MAPPING
        )) {
          if (file === clientFile) {
            shouldKeep = features.some((feature) =>
              supportedFeatures.includes(feature)
            )
            break
          }
        }

        if (!shouldKeep) {
          filesToRemove.push(filePath)
        }
      }
    })
  }

  // Remove filtered files
  filesToRemove.forEach((filePath) => {
    fs.unlinkSync(filePath)
    console.log(
      chalk.yellow(
        `🗑️  Removed ${path.basename(filePath)} (not needed for this template)`
      )
    )
  })

  // Clean up empty directories
  const cleanEmptyDirs = (dirPath: string): void => {
    if (!fs.existsSync(dirPath)) return
    const files = fs.readdirSync(dirPath)
    if (files.length === 0) {
      fs.rmdirSync(dirPath)
      console.log(
        chalk.yellow(`🗑️  Removed empty directory ${path.basename(dirPath)}`)
      )
    }
  }

  cleanEmptyDirs(path.join(srcPath, 'functions'))
  cleanEmptyDirs(path.join(srcPath, 'wirings'))
}

export function updatePackageJSONScripts(
  targetPath: string,
  appName: string,
  packageManager: string,
  supportedFeatures: string[]
): void {
  const packageFilePath = path.join(targetPath, 'package.json')
  let packageJsonString = fs.readFileSync(packageFilePath, 'utf-8')
  packageJsonString = packageJsonString.replaceAll(
    'npm run',
    `${packageManager} run`
  )
  const packageJson = JSON.parse(packageJsonString)
  delete packageJson.scripts.tsc
  delete packageJson.scripts.ncu
  delete packageJson.packageManager

  packageJson.scripts.postinstall = 'pikku all'

  // Create test script based on supported features
  // For regular templates, construct run-tests.sh command with appropriate flags
  const testFlags: string[] = []
  if (supportedFeatures.includes('http')) {
    testFlags.push('--http')
  }
  if (supportedFeatures.includes('channel')) {
    testFlags.push('--websocket')
  }
  if (supportedFeatures.includes('rpc')) {
    testFlags.push('--rpc')
  }
  if (supportedFeatures.includes('sse')) {
    testFlags.push('--http-sse')
  }
  if (supportedFeatures.includes('queue')) {
    testFlags.push('--queue')
  }
  if (supportedFeatures.includes('mcp')) {
    testFlags.push('--mcp')
  }
  if (supportedFeatures.includes('cli')) {
    testFlags.push('--cli')
  }
  // Only add test script if it doesn't already exist
  if (!packageJson.scripts.test) {
    packageJson.scripts.test = `bash run-tests.sh${testFlags.length > 0 ? ' ' + testFlags.join(' ') : ''}`
  }

  if (packageManager === 'yarn') {
    packageJson.packageManager = 'yarn@4.9.2'
  } else if (packageManager === 'bun') {
    packageJson.packageManager = 'bun@1.4.3'
  }

  packageJson.scripts.pikku = 'pikku all'

  // Remove addon dependency unless 'addon' is supported
  if (!supportedFeatures.includes('addon')) {
    if (packageJson.dependencies?.['@pikku/templates-function-addon']) {
      delete packageJson.dependencies['@pikku/templates-function-addon']
    }
  }

  packageJson.name = appName
  fs.writeFileSync(packageFilePath, JSON.stringify(packageJson, null, 2))
}

/**
 * Versions of the lint tooling `pikku validate` requires. Keep in step with
 * OXLINT_VERSION / OXLINT_TSGOLINT_VERSION in packages/cli
 * (src/functions/validate/oxlint-enable.ts): oxlint 1.86 peers
 * `oxlint-tsgolint >=7.0.2003`.
 */
export const OXLINT_VERSION = '^1.86.0'
export const OXLINT_TSGOLINT_VERSION = '^7.0.2003'

/**
 * Sets a new app up so `pikku validate` passes its oxlint checks: both
 * packages as devDependencies, a `.oxlintrc.json` with the type-aware promise
 * rules at error (a forgotten `await` on an async webhook verifier is a truthy
 * Promise), the code-policy rules with their bootstrap and test exemption, and
 * a `lint` script. Existing files are never overwritten.
 */
export function ensureOxlintSetup(targetPath: string): void {
  const packageFilePath = path.join(targetPath, 'package.json')
  const packageJson = JSON.parse(fs.readFileSync(packageFilePath, 'utf-8'))
  packageJson.devDependencies = {
    ...packageJson.devDependencies,
    oxlint: packageJson.devDependencies?.oxlint ?? OXLINT_VERSION,
    'oxlint-tsgolint':
      packageJson.devDependencies?.['oxlint-tsgolint'] ??
      OXLINT_TSGOLINT_VERSION,
  }
  packageJson.scripts = {
    ...packageJson.scripts,
    lint: packageJson.scripts?.lint ?? 'oxlint --type-aware',
  }
  fs.writeFileSync(packageFilePath, JSON.stringify(packageJson, null, 2))

  const configPath = path.join(targetPath, '.oxlintrc.json')
  if (!fs.existsSync(configPath)) {
    fs.writeFileSync(
      configPath,
      JSON.stringify(
        {
          $schema: './node_modules/oxlint/configuration_schema.json',
          plugins: ['typescript', 'unicorn', 'oxc'],
          jsPlugins: ['@pikku/cli/oxlint'],
          options: { typeAware: true },
          rules: {
            'typescript/no-misused-promises': 'error',
            'typescript/no-floating-promises': 'error',
            'no-empty': 'error',
            'typescript/ban-ts-comment': 'error',
            'typescript/no-explicit-any': 'error',
            'unicorn/no-abusive-eslint-disable': 'error',
            ...oxlintPolicyRules(),
            'pikku/prefer-execute-take-first-or-throw': 'error',
            'pikku/no-plain-error': 'error',
            'pikku/no-forbidden-in-function': 'error',
            'pikku/no-session-guard': 'error',
            'pikku/no-raw-control': 'error',
            'pikku/no-idle-own-part': 'error',
            'pikku/no-own-look': 'warn',
          },
          overrides: [oxlintExemptOverride(), oxlintLibraryOverride()],
          ignorePatterns: ['**/*.gen.ts', '**/.pikku/**'],
        },
        null,
        2
      ) + '\n'
    )
  }
}

/**
 * The code-policy rules `pikku validate` requires by default (`lint.enforce*`
 * in pikku.config.json). Kept equal to `newOxlintConfig()` in packages/cli
 * (src/functions/validate/oxlint-enable.ts); a test there compares the two.
 */
const oxlintPolicyRules = () => {
  const restrict = (
    names: Array<string | [string, string[]]>,
    message: string
  ) =>
    names.map((n) => ({
      name: typeof n === 'string' ? n : n[0],
      ...(typeof n === 'string' ? {} : { importNames: n[1] }),
      allowTypeImports: true,
      message,
    }))
  const property = (object: string, name: string, message: string) => ({
    object,
    property: name,
    message,
  })
  const content =
    'Use the `content` service: keyed, project-scoped, with signed reads and writes.'
  const supervisor = 'Run processes through the Supervisor, not child_process.'
  const cli = 'Expose a `pikku` CLI command rather than parsing argv.'
  return {
    'no-restricted-imports': [
      'error',
      {
        paths: [
          ...restrict(
            [
              'fs',
              'node:fs',
              'fs/promises',
              'node:fs/promises',
              'fs-extra',
              'graceful-fs',
            ],
            content
          ),
          ...restrict(
            [
              'child_process',
              'node:child_process',
              'execa',
              'cross-spawn',
              'shelljs',
            ],
            supervisor
          ),
          ...restrict(
            [
              'commander',
              'yargs',
              'minimist',
              ['node:util', ['parseArgs']],
              ['util', ['parseArgs']],
            ],
            cli
          ),
        ],
      },
    ],
    'typescript/no-require-imports': 'error',
    'no-restricted-properties': [
      'error',
      property(
        'process',
        'env',
        'Use the `variables` service for values and the `secrets` service for secrets.'
      ),
      property(
        'globalThis',
        'process',
        'Use the `variables` service for values and the `secrets` service for secrets.'
      ),
      property(
        'global',
        'process',
        'Use the `variables` service for values and the `secrets` service for secrets.'
      ),
      property(
        'self',
        'process',
        'Use the `variables` service for values and the `secrets` service for secrets.'
      ),
      property(
        'Bun',
        'spawn',
        'Run processes through the Supervisor, not Bun.spawn.'
      ),
      property(
        'Bun',
        'spawnSync',
        'Run processes through the Supervisor, not Bun.spawn.'
      ),
      property(
        'Bun',
        '$',
        'Run processes through the Supervisor, not Bun.spawn.'
      ),
      property(
        'globalThis',
        'Bun',
        'Run processes through the Supervisor, not Bun.spawn.'
      ),
      property(
        'global',
        'Bun',
        'Run processes through the Supervisor, not Bun.spawn.'
      ),
      property(
        'self',
        'Bun',
        'Run processes through the Supervisor, not Bun.spawn.'
      ),
      property(
        'process',
        'argv',
        'Expose a `pikku` CLI command rather than reading argv.'
      ),
      property(
        'Bun',
        'argv',
        'Expose a `pikku` CLI command rather than reading argv.'
      ),
      property(
        'Deno',
        'args',
        'Expose a `pikku` CLI command rather than reading argv.'
      ),
      property(
        'globalThis',
        'Deno',
        'Expose a `pikku` CLI command rather than reading argv.'
      ),
      property(
        'global',
        'Deno',
        'Expose a `pikku` CLI command rather than reading argv.'
      ),
      property(
        'self',
        'Deno',
        'Expose a `pikku` CLI command rather than reading argv.'
      ),
    ],
  }
}

/** Entry points, tooling and tests read the disk, the environment and argv. */
const oxlintExemptOverride = () => ({
  files: [
    '**/start.ts',
    '**/server.ts',
    '**/bin/**',
    '**/scripts/**',
    '**/artifacts/**',
    '**/*.test.ts',
    '**/*.test.tsx',
    '**/*.spec.ts',
    '**/*.spec.tsx',
  ],
  rules: {
    'no-restricted-imports': 'off',
    'typescript/no-require-imports': 'off',
    'no-restricted-properties': 'off',
    'pikku/prefer-execute-take-first-or-throw': 'off',
    'pikku/no-plain-error': 'off',
    'pikku/no-forbidden-in-function': 'off',
    'pikku/no-session-guard': 'off',
    'pikku/no-raw-control': 'off',
    'pikku/no-idle-own-part': 'off',
    'pikku/no-own-look': 'off',
  },
})

/** The component library is where raw elements are turned into components. */
const oxlintLibraryOverride = () => ({
  files: ['**/components/ui/**', '**/*.stories.tsx'],
  rules: {
    'pikku/no-raw-control': 'off',
    'pikku/no-idle-own-part': 'off',
    'pikku/no-own-look': 'off',
  },
})

/**
 * Removes version constraints from @pikku/* packages when using yarn link.
 * This prevents yarn from trying to fetch unreleased versions from npm.
 * Also adds resolutions for shared dependencies to avoid type mismatches.
 */
export function preparePackageJsonForYarnLink(targetPath: string): void {
  const packageFilePath = path.join(targetPath, 'package.json')
  const packageJson = JSON.parse(fs.readFileSync(packageFilePath, 'utf-8'))

  // Remove version constraints from all @pikku/* packages
  const deps = ['dependencies', 'devDependencies', 'peerDependencies'] as const
  for (const depType of deps) {
    if (packageJson[depType]) {
      for (const pkg of Object.keys(packageJson[depType])) {
        if (
          pkg.startsWith('@pikku/') ||
          pkg === 'pikku' ||
          pkg === 'create-pikku'
        ) {
          packageJson[depType][pkg] = '*'
        }
      }
    }
  }

  fs.writeFileSync(packageFilePath, JSON.stringify(packageJson, null, 2))
}

const transientNetworkSignals = [
  'fetch failed',
  'socket hang up',
  'network',
  'timeout',
  'timed out',
  'econnreset',
  'econnrefused',
  'enotfound',
  'eai_again',
  'epipe',
  'etimedout',
  '408',
  '425',
  '429',
  '500',
  '502',
  '503',
  '504',
]

/**
 * A download that failed because the far end was briefly unavailable is worth
 * asking again; one that failed because the thing is not there is an answer.
 * The distinction matters most for a deleted branch, whose 404 must surface
 * immediately rather than after a round of retries.
 */
export function isTransientNetworkError(error: unknown): boolean {
  const message = (
    error instanceof Error ? error.message : String(error)
  ).toLowerCase()

  if (message.includes('404') || message.includes('not found')) {
    return false
  }

  return transientNetworkSignals.some((signal) => message.includes(signal))
}

export type NetworkRetryOptions = {
  attempts?: number
  delayMs?: number
  onRetry?: (error: unknown, attempt: number) => void
}

export async function withNetworkRetry<T>(
  operation: () => Promise<T>,
  { attempts = 3, delayMs = 1000, onRetry }: NetworkRetryOptions = {}
): Promise<T> {
  let lastError: unknown

  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await operation()
    } catch (error) {
      lastError = error
      if (attempt === attempts || !isTransientNetworkError(error)) {
        throw error
      }
      onRetry?.(error, attempt)
      if (delayMs > 0) {
        await new Promise((resolve) =>
          setTimeout(resolve, delayMs * 2 ** (attempt - 1))
        )
      }
    }
  }

  throw lastError
}

/** The repository the default template is downloaded from. */
export const STARTER_TEMPLATE_SOURCE = 'gh:pikkujs/starter-template'

/**
 * The starter ref a scaffold downloads unless `--version` names another: always the latest `main` of the starter
 * repository. The starter is not pinned to a commit, so a new project is made from what the starter is now, never
 * from a copy that has fallen behind the CLI it installs.
 */
export const STARTER_TEMPLATE_REF = 'main'

export class EmptyTemplateError extends Error {
  constructor(source: string) {
    super(
      `The template downloaded from ${source} is empty or incomplete: it has no package.json. No project was created from it. Check that the template and ref exist.`
    )
    this.name = 'EmptyTemplateError'
  }
}

/**
 * Downloads `source` into `dir` and refuses a result without a package.json.
 * The download itself succeeds for a directory the repository archive leaves
 * empty, such as a git submodule or a path that does not exist.
 */
export async function downloadPopulatedTemplate(
  source: string,
  dir: string,
  download: (source: string, dir: string) => Promise<unknown>,
  retryOptions?: NetworkRetryOptions
): Promise<void> {
  await withNetworkRetry(() => download(source, dir), retryOptions)
  if (!fs.existsSync(path.join(dir, 'package.json'))) {
    throw new EmptyTemplateError(source)
  }
}

/**
 * Runs `operation` with a new, empty directory inside `targetPath`, so it only
 * ever holds what this run downloaded and moving files out of it never crosses
 * a filesystem. If `operation` fails, the directories created here are removed.
 */
export async function withStagingDir<T>(
  targetPath: string,
  operation: (stagingDir: string) => Promise<T>
): Promise<T> {
  const createdDir = fs.mkdirSync(targetPath, { recursive: true })
  const stagingDir = fs.mkdtempSync(path.join(targetPath, '.create-pikku-'))
  try {
    return await operation(stagingDir)
  } catch (error) {
    if (createdDir) {
      fs.rmSync(createdDir, { recursive: true, force: true })
    }
    throw error
  } finally {
    fs.rmSync(stagingDir, { recursive: true, force: true })
  }
}
