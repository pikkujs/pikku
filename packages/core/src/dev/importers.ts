import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { resolveImport } from './module-runner.js'

const SPECIFIER =
  /(?:\bfrom|\bimport|\brequire)\s*\(?\s*(['"])((?:\.{1,2}\/|#)[^'"]+)\1/g
/** Something the running process holds: a function, or a wiring made by loading the file. */
const REGISTERS = /\b(?:pikku|wire|define)[A-Z]\w*\s*[<(]/

const sourceFiles = (dir: string, skipped: (name: string) => boolean) => {
  const files: string[] = []
  const visit = (at: string) => {
    let entries
    try {
      entries = readdirSync(at, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue
      const path = join(at, entry.name)
      if (entry.isDirectory()) {
        if (!skipped(entry.name)) visit(path)
      } else if (/\.tsx?$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
        files.push(path)
      }
    }
  }
  visit(dir)
  return files
}

/**
 * The files that hold functions or wirings and import one of `changed`, directly
 * or through others. The running process keeps what they loaded at the start, so
 * they have to run again for the change to be seen.
 */
export const registeringImporters = (
  dirs: string[],
  changed: Iterable<string>,
  skipped: (name: string) => boolean
): string[] => {
  const importers = new Map<string, Set<string>>()
  const registers = new Set<string>()
  for (const path of new Set(
    dirs.flatMap((dir) => sourceFiles(dir, skipped))
  )) {
    let source
    try {
      source = readFileSync(path, 'utf-8')
    } catch {
      continue
    }
    if (REGISTERS.test(source)) registers.add(path)
    for (const [, , specifier] of source.matchAll(SPECIFIER)) {
      const imported = resolveImport(specifier!, dirname(path))
      if (!imported) continue
      const known = importers.get(imported) ?? new Set()
      importers.set(imported, known.add(path))
    }
  }
  const seen = new Set(changed)
  const found: string[] = []
  for (const path of seen) {
    for (const importer of importers.get(path) ?? []) {
      if (seen.has(importer)) continue
      // Sets are walked in the order things are added, so its importers follow.
      seen.add(importer)
      if (registers.has(importer)) found.push(importer)
    }
  }
  return found
}
