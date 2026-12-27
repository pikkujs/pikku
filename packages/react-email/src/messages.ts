import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

type Paraglide = {
  compile: (options: {
    project: string
    outdir: string
    strategy: string[]
    emitTsDeclarations: boolean
    emitReadme: boolean
  }) => Promise<unknown>
}

/**
 * Compiles the paraglide messages of the project at `root` (its `project.inlang`)
 * into `outdir`, which is `<root>/src/paraglide` unless given. Returns the folder
 * and the project's locales, or `null` when the project has no `project.inlang`.
 *
 * `@inlang/paraglide-js` is the project's own dependency, resolved from
 * `<root>/package.json`; it throws an error naming the package when it is missing.
 */
export const compileMessages = async (
  root: string,
  outdir: string = join(root, 'src/paraglide')
): Promise<{ outdir: string; locales: string[] } | null> => {
  const project = join(root, 'project.inlang')
  if (!existsSync(project)) return null

  let resolved: string
  try {
    resolved = createRequire(join(root, 'package.json')).resolve(
      '@inlang/paraglide-js'
    )
  } catch (error) {
    throw new Error(
      `@inlang/paraglide-js is required to compile the messages of ${root}: add it to that package's devDependencies. ${(error as Error).message}`,
      { cause: error }
    )
  }
  const { compile } = (await import(pathToFileURL(resolved).href)) as Paraglide
  await compile({
    project,
    outdir,
    strategy: ['baseLocale'],
    emitTsDeclarations: true,
    emitReadme: false,
  })

  const settings = JSON.parse(
    readFileSync(join(project, 'settings.json'), 'utf8')
  ) as { locales?: string[] }
  return { outdir, locales: settings.locales ?? [] }
}
