import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { findOwnParts, ownPartsReport } from './oxlint/find-own-parts.js'

export type OwnPartsOptions = {
  /** Folders to read, relative to the Vite root. Defaults to `['src']`. */
  dirs?: string[]
  /** The list to write, relative to the Vite root. Defaults to `.pikku/own-parts.md`. */
  out?: string
}

/** Writes the list when Vite starts and again when a source file changes. */
export const ownParts = ({
  dirs = ['src'],
  out = '.pikku/own-parts.md',
}: OwnPartsOptions = {}) => {
  let root = process.cwd()
  let written: string | undefined
  const write = async () => {
    const report = ownPartsReport(await findOwnParts(root, dirs))
    if (report === written) return
    const path = resolve(root, out)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, report)
    written = report
  }
  return {
    name: 'pikku:own-parts',
    configResolved(config: { root: string }) {
      root = config.root
    },
    buildStart: write,
    async watchChange(id: string) {
      if (/\.[jt]sx$/.test(id)) await write()
    },
  }
}
