#!/usr/bin/env node

const logo = `
 ______ _ _     _           
(_____ (_) |   | |          
 _____) )| |  _| |  _ _   _ 
|  ____/ | |_/ ) |_/ ) | | |
| |    | |  _ (|  _ (| |_| |
|_|    |_|_| _)_| _)____/ 
`

import chalk from 'chalk'
import { input, select, Separator } from '@inquirer/prompts'
import path from 'path'
import { downloadTemplate } from 'giget'
import { createSpinner } from 'nanospinner'
import {
  cleanPikkuConfig,
  cleanTSConfig,
  downloadPopulatedTemplate,
  filterFilesByFeatures,
  mergeDirectories,
  mergeJsonFiles,
  removeFunctionsOnlyFiles,
  replaceFunctionReferences,
  serverlessChanges,
  updatePackageJSONScripts,
  ensureOxlintSetup,
  withStagingDir,
  wranglerChanges,
} from './utils.js'
import {
  defaultTemplate,
  RECIPES,
  resolveChoice,
  TEMPLATES,
  UnknownChoiceError,
  type Recipe,
  type Template,
} from './catalog.js'
import { stripTemplateDir, TemplateStripError } from './strip.js'
import {
  assertBunAvailable,
  installDependencies,
  runStep,
  SetupError,
  shopNextSteps,
  starterNextSteps,
  starterPackageManager,
} from './setup-steps.js'
import { program } from 'commander'
import fs, { unlinkSync, writeFileSync } from 'fs'

const BASE_URL = 'gh:pikkujs/pikku/recipes'
const DEFAULT_PROJECT_NAME = 'my-app'
const DEFAULT_PIKKUSTUDIO_APP = 'app'

const packageManagers = ['npm', 'yarn', 'pnpm', 'bun'] as const

type PackageManager = (typeof packageManagers)[number]

interface CliOptions {
  name: string
  template: string
  bun?: boolean
  version: string
  install: boolean
  skipInstall?: boolean
  packageManager: PackageManager
  yarnLink?: string
  variations?: boolean
  frontend?: string
}

// 🏗 Add CLI Flags with Commander.js
program
  .option(
    '-t, --template <template>',
    `Full app to create (${TEMPLATES.map((t) => t.name).join(', ')}); a recipe name is also accepted`
  )
  .option(
    '-r, --recipe <recipe>',
    'Recipe to create: only the parts needed to run Pikku in one place (express, aws-lambda, bullmq, ...)'
  )
  .option('-v, --version <version>', 'Version')
  .option('-n, --name <name>', 'Project name')
  .option('-i, --install', 'Install dependencies')
  .option(
    '--skip-install',
    'Skip installing dependencies (useful when the caller will run install manually)'
  )
  .option(
    '-p, --package-manager <packageManager>',
    'Package manager (the starter template only accepts bun)'
  )
  .option('--yarn-link <link>', 'Yarn link (for local pikku development)')
  .option('--variations', 'Show all template variations')
  .option('--frontend <frontend>', 'Frontend app to keep for cloud')
  .parse(process.argv)

const cliOptions = program.opts()

async function setupRecipe(cliOptions: CliOptions, recipe: Recipe) {
  const { version, name: projectPath, packageManager, template } = cliOptions
  const targetPath = path.join(process.cwd(), projectPath)
  const name = projectPath.split('/').pop()!
  const versionRef = version ? `#${version}` : ''

  const functionsUrl = `${BASE_URL}/functions${versionRef}`
  const templateUrl = `${BASE_URL}/${template}${versionRef}`

  const spinner = createSpinner('Downloading template...').start()

  try {
    const supportedFeatures = [...recipe.supports]

    await withStagingDir(targetPath, async (stagingDir) => {
      // Download both templates, with optional version (branch/tag)
      const functionsPath = path.join(stagingDir, 'functions')
      const templatePath = path.join(stagingDir, 'template')

      await downloadWithRetry(functionsUrl, functionsPath, spinner)
      await downloadWithRetry(templateUrl, templatePath, spinner)

      spinner.success()

      // Filter files based on supported features
      filterFilesByFeatures(functionsPath, supportedFeatures)

      // Merge and process files
      mergeJsonFiles([functionsPath, templatePath], targetPath, 'package.json')
      mergeJsonFiles(
        [functionsPath, templatePath],
        targetPath,
        'pikku.config.json'
      )
      mergeJsonFiles([functionsPath, templatePath], targetPath, 'tsconfig.json')
      mergeDirectories(functionsPath, targetPath)
      mergeDirectories(templatePath, targetPath)
    })
    replaceFunctionReferences(targetPath)
    if (template !== 'functions') {
      removeFunctionsOnlyFiles(targetPath)
    }
    cleanTSConfig(targetPath)
    cleanPikkuConfig(targetPath, supportedFeatures)
    wranglerChanges(targetPath, name)
    serverlessChanges(targetPath, name)
    updatePackageJSONScripts(
      targetPath,
      name,
      packageManager,
      supportedFeatures
    )
    ensureOxlintSetup(targetPath)

    if (packageManager === 'yarn') {
      writeFileSync(path.join(targetPath, 'yarn.lock'), '')
    }
  } catch (e) {
    spinner.error()
    console.log(
      chalk.red(`Failed to download templates: ${(e as Error).message}`)
    )
    process.exit(1)
  }

  await installDependencies(targetPath, cliOptions)

  console.log(chalk.green('\n✅ Project setup complete!'))
  console.log(`Run the following command to get started:\n`)
  console.log(chalk.bold(`cd ${name}`))
}

/**
 * api.github.com answers a tarball request with a 504 often enough that a
 * single attempt makes a whole scaffold — and every CI job that scaffolds —
 * fail on the weather. A missing template still fails at once; only the blips
 * are asked again.
 */
async function downloadWithRetry(
  source: string,
  dir: string,
  spinner: ReturnType<typeof createSpinner>
) {
  return downloadPopulatedTemplate(
    source,
    dir,
    (source, dir) => downloadTemplate(source, { dir }),
    {
      onRetry: (error, attempt) => {
        spinner.update({
          text: `Downloading template... (retry ${attempt} after ${(error as Error).message})`,
        })
      },
    }
  )
}

async function cloneRepo(
  cliOptions: CliOptions,
  repository: string,
  prepare?: (templatePath: string) => void
) {
  const { version, name } = cliOptions
  const targetPath = path.join(process.cwd(), name)
  const source = `${repository}#${version}`

  const spinner = createSpinner(`Downloading ${source}...`).start()

  try {
    await withStagingDir(targetPath, async (stagingDir) => {
      const templatePath = path.join(stagingDir, 'template')
      await downloadWithRetry(source, templatePath, spinner)
      prepare?.(templatePath)
      mergeDirectories(templatePath, targetPath)
    })

    try {
      if (cliOptions.packageManager !== 'npm') {
        unlinkSync(path.join(targetPath, 'package-lock.json'))
      }
    } catch {}
    try {
      if (cliOptions.packageManager !== 'yarn') {
        unlinkSync(path.join(targetPath, 'yarn.lock'))
      }
    } catch {}

    spinner.success()
  } catch (e) {
    spinner.error()
    if (e instanceof TemplateStripError) {
      console.log(
        chalk.red(
          `The template's website-only content could not be removed, so no project was created.\n${e.message}`
        )
      )
    } else {
      console.log(
        chalk.red(`Failed to download templates: ${(e as Error).message}`)
      )
    }
    process.exit(1)
  }

  return targetPath
}

/**
 * Asks what to create: a full app (template) or the parts needed to run Pikku
 * in one place (recipe), then which one.
 */
async function pickChoice(): Promise<Template | Recipe> {
  const kind = await select({
    message: 'What would you like to create?',
    choices: [
      {
        name: 'A full app (template)',
        value: 'template' as const,
        description: TEMPLATES.map((t) => t.name).join(', '),
      },
      {
        name: 'Pikku in a runtime (recipe)',
        value: 'recipe' as const,
        description:
          'express, fastify, aws-lambda, cloudflare-workers, bullmq, ...',
      },
    ],
  })
  const entries: readonly (Template | Recipe)[] =
    kind === 'template' ? TEMPLATES : RECIPES
  return select({
    message:
      kind === 'template'
        ? 'Which template would you like to use?'
        : 'Which recipe would you like to use?',
    choices: entries.map((entry) => ({
      name: entry.name,
      value: entry,
      description: entry.description,
    })),
  })
}

async function run() {
  console.log(chalk.hex('#a863ee').bold(logo))
  console.log(
    chalk.hex('#a863ee').bold('Welcome to the Pikku Project Generator!\n')
  )

  const name =
    cliOptions.name ||
    (cliOptions.variations
      ? await input({
          message: 'Project name:',
          default: cliOptions.name || DEFAULT_PROJECT_NAME,
        })
      : DEFAULT_PROJECT_NAME)

  let choice: Template | Recipe
  try {
    choice =
      resolveChoice({
        template: cliOptions.template,
        recipe: cliOptions.recipe,
      }) ?? (cliOptions.variations ? await pickChoice() : defaultTemplate())
  } catch (error) {
    if (error instanceof UnknownChoiceError) {
      throw new SetupError(error.message)
    }
    throw error
  }
  const bunTemplate = choice.kind === 'template' && choice.bun

  const version =
    cliOptions.version || (choice.kind === 'template' ? choice.ref : 'main')

  const packageManager = bunTemplate
    ? starterPackageManager(cliOptions, choice.name)
    : cliOptions.packageManager ||
      (cliOptions.variations
        ? await select({
            message: 'Which package manager do you want to use?',
            choices: [
              {
                name: 'npm',
                value: 'npm',
                description: 'npm is the most popular package manager',
              },
              {
                name: 'yarn',
                value: 'yarn',
                description: 'yarn is what pikku usually uses',
              },
              {
                name: 'bun',
                value: 'bun',
                description: 'bun support is still experimental',
              },
              new Separator(),
              {
                name: 'pnpm',
                value: 'pnpm',
                disabled: '(pnpm is not available)',
              },
            ],
          })
        : choice.name === 'bun'
          ? 'bun'
          : 'npm')

  const install =
    !cliOptions.skipInstall && (cliOptions.install || !cliOptions.variations)

  if (bunTemplate && install) {
    assertBunAvailable(undefined, choice.name)
  }

  const selectedOptions: CliOptions = {
    name,
    template: choice.name,
    bun: bunTemplate,
    version,
    install,
    packageManager,
    yarnLink: cliOptions.yarnLink,
    variations: cliOptions.variations,
    frontend: cliOptions.frontend,
  }

  if (choice.kind === 'recipe') {
    await setupRecipe(selectedOptions, choice)
  } else if (choice.name === 'starter') {
    await setupCloud(selectedOptions, choice)
  } else {
    await setupFullTemplate(selectedOptions, choice)
  }
}

/**
 * Downloads a full app from its own repository and, when the template asks for
 * it, removes the content that exists only for the website (see strip.ts).
 */
async function setupFullTemplate(cliOptions: CliOptions, template: Template) {
  const { name } = cliOptions
  const targetPath = await cloneRepo(
    cliOptions,
    template.source,
    template.strip
      ? (templatePath) => {
          const { removed, edited, removedScripts } =
            stripTemplateDir(templatePath)
          console.log(
            chalk.green(
              `\nRemoved website-only content: ${removed.length} file(s), @snippet markers in ${edited.length} file(s), ${removedScripts.length} package.json script(s).`
            )
          )
        }
      : undefined
  )

  await installDependencies(targetPath, cliOptions)

  console.log(chalk.green('\n✅ Project setup complete!'))
  console.log(
    `Run the following command${template.bun ? 's' : ''} to get started:\n`
  )
  console.log(
    chalk.bold(
      template.name === 'online-shop'
        ? shopNextSteps(name, cliOptions.install).join('\n')
        : `cd ${name}`
    )
  )
}

// Pretty labels for apps the starter ships. Anything missing from this map
// falls back to the directory name in the picker.
const cloudAppLabels: Record<string, string> = {
  app: 'React + Vite + Tailwind + shadcn',
}

async function setupCloud(cliOptions: CliOptions, template: Template) {
  // Clone the starter first so the picker reflects whatever apps the
  // template *actually* ships — avoids drift between this CLI and the
  // template repo when new scaffolds are added.
  const targetPath = await cloneRepo(cliOptions, template.source)
  const appsDir = path.join(targetPath, 'apps')

  if (!fs.existsSync(appsDir)) {
    console.log(
      chalk.yellow(
        'No apps/ directory in the cloned template — skipping app picker.'
      )
    )
    return
  }

  const availableApps = fs
    .readdirSync(appsDir, { withFileTypes: true })
    .filter(
      (d) =>
        d.isDirectory() &&
        fs.existsSync(path.join(appsDir, d.name, 'package.json'))
    )
    .map((d) => d.name)

  if (availableApps.length === 0) return

  if (cliOptions.frontend && !availableApps.includes(cliOptions.frontend)) {
    console.log(
      chalk.red(
        `Unknown frontend "${cliOptions.frontend}". Available options: ${availableApps.join(', ')}`
      )
    )
    process.exit(1)
  }

  const selectedApp =
    cliOptions.frontend && availableApps.includes(cliOptions.frontend)
      ? cliOptions.frontend
      : cliOptions.variations
        ? await select({
            message: 'Which frontend would you like to start with?',
            choices: availableApps.map((id) => ({
              name: cloudAppLabels[id] ?? id,
              value: id,
            })),
          })
        : availableApps.includes(DEFAULT_PIKKUSTUDIO_APP)
          ? DEFAULT_PIKKUSTUDIO_APP
          : availableApps[0]

  // Safe from path traversal: ids come from a directory listing inside
  // `appsDir`, never from user input or external config.
  for (const id of availableApps) {
    if (id === selectedApp) continue
    fs.rmSync(path.join(appsDir, id), { recursive: true, force: true })
  }

  console.log(
    chalk.green(
      `\nKept apps/${selectedApp} — other frontend scaffolds removed.`
    )
  )

  await installDependencies(targetPath, cliOptions)

  console.log(chalk.green('\n✅ Project setup complete!'))
  console.log(`Run the following commands to get started:\n`)
  console.log(
    chalk.bold(starterNextSteps(cliOptions.name, cliOptions.install).join('\n'))
  )

  if (cliOptions.install) {
    console.log(chalk.blue('\n🚀 Starting dev server...'))
    runStep(
      'bun',
      ['run', 'dev'],
      targetPath,
      'The project files are installed; run the commands listed above in that directory.'
    )
  }
}

run().catch((error) => {
  if (error instanceof SetupError) {
    console.error(chalk.red(`\n${error.message}`))
  } else {
    console.error(chalk.red('Failed to create project:'), error)
  }
  process.exit(1)
})
