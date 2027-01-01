import { resolve } from 'node:path'
import type { PrimitiveMetadata } from '@pikku/inspector'
import { getFileImportRelativePath } from '../../../utils/file-import-path.js'

// Only the owner publishes service names. Providers export named declarations
// from their own files, loaded when a wired instance opts into that provider.
export const serializeRegistrations = (
  metadata: PrimitiveMetadata | undefined,
  owner: string,
  rootDir: string,
  file: string
) => {
  if (!metadata) return
  const targets = Object.entries(metadata.primitives).flatMap(([name, def]) => {
    if (!('register' in def)) return []
    const module = owner + (def.subpath?.slice(1) ?? '')
    return [[name, { module, service: def.register.service }]]
  })
  const registrations = Object.entries(metadata.registrations ?? {}).map(
    ([id, entry]) => {
      const path = getFileImportRelativePath(
        file,
        resolve(rootDir, entry.file),
        {},
        true
      )
      const ref = JSON.stringify({ ...entry.origin, name: entry.config.name })
      return `{ ...${ref}, load: async () => (await import(${JSON.stringify(path)}))[${JSON.stringify(id)}] }`
    }
  )
  if (!targets.length && !registrations.length) return
  return `{
  targets: ${JSON.stringify(Object.fromEntries(targets))},
  registrations: [${registrations.join(',\n    ')}]
}`
}
