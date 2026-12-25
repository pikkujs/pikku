import { readdir, readFile } from 'node:fs/promises'
import { join, relative, resolve, sep } from 'node:path'
import { ownPartsIn } from './own-parts.js'

export type FoundOwnPart = {
  /** Relative to the root, with `/`. */
  file: string
  /** Where the comment is, counting from 1. */
  line: number
  why: string
  /** The first line of the code the reason is for. */
  code: string
}

const SKIP = new Set(['node_modules', 'dist', 'build'])

/** Where the rules are off: the library itself, stories and tests. */
const EXEMPT = /(?:^|\/)components\/ui\/|\.(?:stories|test|spec)\.[jt]sx$/

/** A list must not stop a build, so a folder or file that is gone counts as empty. */
const orNothing = async <T>(reading: Promise<T>, nothing: T): Promise<T> => {
  try {
    return await reading
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return nothing
    throw error
  }
}

const sourcesIn = async (dir: string): Promise<string[]> => {
  const entries = await orNothing(readdir(dir, { withFileTypes: true }), [])
  const found = await Promise.all(
    entries.map(async (entry) => {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) {
        return SKIP.has(entry.name) || entry.name.startsWith('.')
          ? []
          : sourcesIn(path)
      }
      return /\.[jt]sx$/.test(entry.name) ? [path] : []
    })
  )
  return found.flat()
}

/** Every `own-part:` reason in the folders, whether or not a page loads the file. */
export const findOwnParts = async (
  root: string,
  dirs: string[] = ['src']
): Promise<FoundOwnPart[]> => {
  const files = (
    await Promise.all(dirs.map((dir) => sourcesIn(resolve(root, dir))))
  ).flat()
  const found = await Promise.all(
    [...new Set(files)].sort().map(async (path) => {
      const file = relative(root, path).split(sep).join('/')
      if (EXEMPT.test(file)) return []
      const source = await orNothing(readFile(path, 'utf8'), '')
      return ownPartsIn(source).map(({ line, why, next }) => ({
        file,
        line,
        why,
        code: source.slice(next).split('\n', 1)[0]!.trim(),
      }))
    })
  )
  return found.flat()
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/** The list a review reads: each file, what it makes by hand, and why. */
export const ownPartsReport = (parts: FoundOwnPart[]): string => {
  const byFile = Map.groupBy(parts, (part) => part.file)
  const files = [...byFile].map(
    ([file, own]) =>
      `## ${file}\n\n${own
        .map(
          ({ line, code, why }) =>
            `- **${why || 'No reason given'}**\n  \`${file}:${line}\` \`\` ${code} \`\``
        )
        .join('\n')}\n`
  )
  return [
    `# Made by hand\n\n${count(parts.length, 'part')} in ${count(byFile.size, 'file')} not made with the component library, and why.\n`,
    ...files,
  ].join('\n')
}
