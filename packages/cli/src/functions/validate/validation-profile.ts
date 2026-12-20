import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isMarkedPackage } from '../../utils/project-packages.js'

export const validationProfile = (
  dir: string
): 'app' | 'platform' | undefined => {
  const file = join(dir, 'pikku.config.json')
  if (
    !existsSync(file) ||
    existsSync(join(dir, 'types', 'application-types.d.ts'))
  )
    return
  try {
    const config = JSON.parse(readFileSync(file, 'utf8'))
    if (isMarkedPackage(config)) return
    return config.validate?.profile === 'platform' ? 'platform' : 'app'
  } catch {
    return 'app'
  }
}
