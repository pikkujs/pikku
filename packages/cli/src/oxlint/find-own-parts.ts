import { readdir, readFile } from 'node:fs/promises'
import { join, relative, resolve, sep } from 'node:path'
import { ownPartsIn, type OwnPart } from './own-parts.js'

export type FoundOwnPart = OwnPart & {
  /** Relative to the root, with `/`. */
  file: string
  /** The line of code the reason is for. */
  code: string
}

const SKIP = new Set(['node_modules', 'dist', 'build'])

const sourcesIn = async (dir: string): Promise<string[]> => {
  const entries = await readdir(dir, { withFileTypes: true })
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
      const source = await readFile(path, 'utf8')
      const lines = source.split('\n')
      return ownPartsIn(source).map((part) => ({
        ...part,
        file: relative(root, path).split(sep).join('/'),
        code: lines[part.endLine]?.trim() ?? '',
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
          ({ endLine, code, why }) =>
            `- **${why || 'No reason given'}**\n  \`${file}:${endLine + 1}\` \`\` ${code} \`\``
        )
        .join('\n')}\n`
  )
  return [
    `# Made by hand\n\n${count(parts.length, 'part')} in ${count(byFile.size, 'file')} not made with the component library, and why.\n`,
    ...files,
  ].join('\n')
}
