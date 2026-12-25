import { existsSync, readFileSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { pikkuCheck, type CheckReport } from '@pikku/core/check'
import { readJsxLiteralTextOf } from '../../../inspector-helpers.js'
import { findWorkspaceMembers } from '../../../utils/project-packages.js'
import { discoverTargets } from '../validate-targets.js'

const isBlock = (name: string) =>
  name.endsWith('.tsx') &&
  !name.endsWith('.stories.tsx') &&
  !name.endsWith('.test.tsx')

const BLOCKS_DIR = 'src/blocks'

/**
 * The packages a project's config lists under `blocks`. A package is a block
 * library because the project says so, never because of its folder's name.
 */
const listed = (config: { blocks?: unknown }): string[] | undefined =>
  Array.isArray(config.blocks)
    ? config.blocks.filter((name): name is string => typeof name === 'string')
    : undefined

const packageName = (dir: string): string | undefined => {
  try {
    return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).name
  } catch {
    return undefined
  }
}

const collectBlocks = async (dir: string, out: string[] = []) => {
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const entry of entries) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) await collectBlocks(path, out)
    else if (isBlock(entry.name)) out.push(path)
  }
  return out
}

const checkPackage = async (
  name: string,
  dir: string,
  report: CheckReport
): Promise<void> => {
  const blocksPath = join(dir, BLOCKS_DIR)
  const files = await collectBlocks(blocksPath)

  if (!existsSync(blocksPath)) {
    report.error('block-package-no-blocks', {
      message: `${name} is listed under "blocks" in pikku.config.json but has no ${BLOCKS_DIR} directory`,
      path: dir,
      fix: `Put the blocks in ${BLOCKS_DIR}, or remove ${name} from "blocks"`,
    })
    return
  }

  const literalsOf = readJsxLiteralTextOf(
    await Promise.all(
      files.map(async (fileName) => ({
        fileName,
        content: await readFile(fileName, 'utf8'),
      }))
    )
  )
  for (const [index, file] of files.entries()) {
    const shown = relative(dir, file)
    const literals = literalsOf[index]!

    for (const { text, line } of literals) {
      report.error('block-literal-string', {
        message: `${name}: ${shown}:${line} renders the literal string "${text}" — a block's words come from messages so the app can translate them`,
        path: file,
        fix: 'Take the text as an I18nString prop, or read it from the messages module',
      })
    }

    if (!existsSync(file.replace(/\.tsx$/, '.stories.tsx'))) {
      report.warn('block-missing-stories', {
        message: `${name}: ${shown} has no stories`,
        path: file,
        fix: `Add ${shown.replace(/\.tsx$/, '.stories.tsx')} covering the block's states through props`,
      })
    }

    if (!literals.length) {
      report.info('block-productized', {
        message: `${name}: ${shown} is productized`,
        path: file,
        fix: '',
      })
    }
  }
}

/**
 * Where a block package can be, nearest first: the project's workspace members,
 * any other package inside it, then the members of a workspace it is itself a
 * member of.
 */
const packageDirs = async (project: string): Promise<string[]> => {
  const root = resolve(project)
  const depth = (label: string) => (label === '.' ? 0 : label.split(sep).length)
  const inside = (await discoverTargets(root)).sort(
    (a, b) => depth(a.label) - depth(b.label) || a.label.localeCompare(b.label)
  )
  const dirs = [
    root,
    ...findWorkspaceMembers(root),
    ...inside.map((target) => target.dir),
  ]
  for (let at = dirname(root); dirname(at) !== at; at = dirname(at)) {
    const members = findWorkspaceMembers(at)
    if (members.includes(root)) dirs.push(...members)
  }
  return dirs
}

/** Where each package is. A name can be used twice, so the nearest one wins. */
const findPackages = async (dir: string): Promise<Map<string, string>> => {
  const byName = new Map<string, string>()
  for (const candidate of await packageDirs(dir)) {
    const name = packageName(candidate)
    if (name && !byName.has(name)) byName.set(name, candidate)
  }
  return byName
}

export const blocks = pikkuCheck({
  title: 'The declared block packages are complete',
  scope: 'package',
  applies: ({ config }) => listed(config) !== undefined,
  func: async ({ files, config }, _data, { report }) => {
    const byName = await findPackages(files.root)
    for (const name of listed(config) ?? []) {
      const dir = byName.get(name)
      if (dir) {
        await checkPackage(name, dir, report)
        continue
      }
      // A typo here would otherwise mean the checks quietly never run.
      report.error('block-package-missing', {
        message: `"${name}" is listed under "blocks" in pikku.config.json but no package with that name exists in this project`,
        path: 'pikku.config.json',
        fix: `Fix the package name, or remove it from "blocks"`,
      })
    }
  },
})
