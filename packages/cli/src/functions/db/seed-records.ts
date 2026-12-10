import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import type { ColumnInfo } from './db-introspector.js'

export type SeedRef = { ref: string; slug: string }
/** A picture in the folder; the column is set to the key it is stored under. */
export type SeedFile = {
  file: string
  bucket: string
  visibility: 'public' | 'private'
}
export type SeedRecord = Record<string, unknown>
export type SeedFiles = Map<string, SeedRecord[]>
export type SeedSchema = Map<string, Map<string, ColumnInfo>>

export const isSeedFile = (value: unknown): value is SeedFile =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as SeedFile).file === 'string' &&
  typeof (value as SeedFile).bucket === 'string'

/** The absolute path of a folder's file, or undefined when it leaves the folder. */
export const insideFolder = (dir: string, file: string): string | undefined => {
  if (isAbsolute(file) || file.includes('\0')) return undefined
  const path = resolve(dir, file)
  const rel = relative(resolve(dir), path)
  return rel && !rel.startsWith('..') && !isAbsolute(rel) ? path : undefined
}

export interface SeedPlan {
  /** Tables in the order they are written: a table a record refers to comes first. */
  order: { file: string; table: string; records: SeedRecord[] }[]
  errors: string[]
}

export const isSeedRef = (value: unknown): value is SeedRef =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as SeedRef).ref === 'string' &&
  typeof (value as SeedRef).slug === 'string'

/** Reads every `<table>.json` of a folder: each holds an array of records. */
export function readSeedFolder(dir: string): SeedFiles {
  if (!existsSync(dir) || !statSync(dir).isDirectory())
    throw new Error(`pikku db seed --from: ${dir} is not a folder`)
  const files: SeedFiles = new Map()
  for (const name of readdirSync(dir).sort()) {
    if (!name.endsWith('.json')) continue
    const parsed: unknown = JSON.parse(readFileSync(join(dir, name), 'utf8'))
    if (
      !Array.isArray(parsed) ||
      parsed.some(
        (r) => typeof r !== 'object' || r === null || Array.isArray(r)
      )
    )
      throw new Error(`${name}: expected an array of records`)
    files.set(name.slice(0, -'.json'.length), parsed as SeedRecord[])
  }
  return files
}

/**
 * Checks a folder's records against the schema, without a database connection,
 * and works out the order to write them in. Nothing is written when `errors`
 * is not empty.
 */
export function planSeed(
  schema: SeedSchema,
  files: SeedFiles,
  dir: string
): SeedPlan {
  const errors: string[] = []
  const tableOf = new Map<string, string>()
  for (const file of files.keys()) {
    const matches = [...schema.keys()].filter(
      (t) => t === file || t.endsWith(`.${file}`)
    )
    if (matches.length === 1) tableOf.set(file, matches[0])
    else if (matches.length === 0)
      errors.push(`${file}.json: the database has no table "${file}"`)
    else
      errors.push(
        `${file}.json: more than one table is called "${file}" (${matches.join(', ')})`
      )
  }

  const needs = new Map<string, Set<string>>()
  const slugs = new Map<string, Set<string>>()
  for (const [file, records] of files) {
    const table = tableOf.get(file)
    if (!table) continue
    const columns = schema.get(table)!
    if (!columns.has('slug')) {
      errors.push(
        `${file}.json: "${table}" has no slug column, so a re-run could not tell which records it already wrote`
      )
      continue
    }
    needs.set(file, new Set())
    slugs.set(file, new Set())
    records.forEach((record, i) => {
      const where = `${file}.json[${i}]`
      if (typeof record.slug !== 'string' || !record.slug)
        errors.push(`${where}: slug is missing`)
      else if (slugs.get(file)!.has(record.slug))
        errors.push(`${where}: slug "${record.slug}" appears twice`)
      else slugs.get(file)!.add(record.slug)
      for (const [field, value] of Object.entries(record)) {
        const column = columns.get(field)
        if (!column) {
          errors.push(`${where}: "${table}" has no column "${field}"`)
          continue
        }
        if (column.generated)
          errors.push(`${where}: "${field}" is generated and cannot be set`)
        if (isSeedFile(value)) {
          const path = insideFolder(dir, value.file)
          if (!path)
            errors.push(
              `${where}: ${field}: ${value.file} is outside the folder`
            )
          else if (!existsSync(path))
            errors.push(`${where}: ${field}: ${value.file} does not exist`)
          if (!value.bucket)
            errors.push(`${where}: ${field}: a picture needs a bucket`)
          if (value.visibility !== 'public' && value.visibility !== 'private')
            errors.push(
              `${where}: ${field}: visibility must be "public" or "private"`
            )
        }
        if (isSeedRef(value)) {
          if (!files.has(value.ref))
            errors.push(
              `${where}: ${field} refers to ${value.ref}/${value.slug}, but there is no ${value.ref}.json`
            )
          else {
            needs.get(file)!.add(value.ref)
          }
        }
      }
    })
  }
  for (const [file, records] of files) {
    for (const [i, record] of records.entries())
      for (const [field, value] of Object.entries(record))
        if (isSeedRef(value) && files.has(value.ref)) {
          const known = files.get(value.ref)!.some((r) => r.slug === value.slug)
          if (!known)
            errors.push(
              `${file}.json[${i}]: ${field} refers to ${value.ref}/${value.slug}, which is not in ${value.ref}.json`
            )
        }
  }

  const order: SeedPlan['order'] = []
  const state = new Map<string, 'visiting' | 'done'>()
  const visit = (file: string, path: string[]) => {
    if (state.get(file) === 'done') return
    if (state.get(file) === 'visiting') {
      errors.push(
        `tables refer to each other in a cycle: ${[...path, file].join(' -> ')}`
      )
      return
    }
    state.set(file, 'visiting')
    for (const dep of needs.get(file) ?? []) visit(dep, [...path, file])
    state.set(file, 'done')
    const table = tableOf.get(file)
    if (table) order.push({ file, table, records: files.get(file)! })
  }
  for (const file of files.keys()) if (needs.has(file)) visit(file, [])
  return { order, errors }
}
