import { readFileSync } from 'node:fs'
import { createAddonResolver } from '../utils/addon-resolution.js'
import { manifest, type PrimitiveMetadata } from './manifest.js'
import { PRIMITIVE_FILE } from './path.js'

export type PrimitivePackage = Pick<
  PrimitiveMetadata,
  'primitives' | 'worldSystems' | 'registrations'
>
export function loadDefinitions(
  dirs: string[],
  pkg: string
): PrimitivePackage | undefined {
  let path: string
  try {
    path = createAddonResolver(dirs).resolve(`${pkg}/.pikku/${PRIMITIVE_FILE}`)
  } catch (error) {
    if (
      ['MODULE_NOT_FOUND', 'ERR_PACKAGE_PATH_NOT_EXPORTED'].includes(
        (error as NodeJS.ErrnoException).code ?? ''
      )
    )
      return
    throw error
  }
  const parsed = manifest.parse(JSON.parse(readFileSync(path, 'utf8')))
  if (
    Object.keys(parsed.primitives).length ||
    parsed.worldSystems ||
    parsed.registrations
  )
    return parsed
}
