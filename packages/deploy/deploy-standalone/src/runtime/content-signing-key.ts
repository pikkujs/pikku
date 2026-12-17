import { randomBytes } from 'node:crypto'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { SecretService } from '@pikku/core/services'

import { DATA_DIR_ENV, PARENT_PID_ENV } from './parent-watch.js'

const SECRET = 'PIKKU_CONTENT_SIGNING_KEY'

/** The file, under the data directory, holding a desktop installation's key. */
export const CONTENT_SIGNING_KEY_FILE = 'content-signing.key'

const installationKey = async (dataDir: string): Promise<string> => {
  const path = join(dataDir, CONTENT_SIGNING_KEY_FILE)
  try {
    return await readFile(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  const key = randomBytes(32).toString('base64url')
  // Renamed into place, so a crash mid-write cannot leave a truncated key.
  await writeFile(`${path}.part`, key, { mode: 0o600 })
  await rename(`${path}.part`, path)
  return key
}

/**
 * The key the built-in content store signs URLs with. A supplied secret always
 * wins. A sidecar of a desktop shell has nobody to supply one, so it creates one
 * on first launch and keeps it with that installation's data. Any other server
 * fails to start without the secret, as its replicas must share it.
 */
export const resolveContentSigningKey = async (
  secrets: SecretService,
  env: Record<string, string | undefined> = process.env
): Promise<string> => {
  const dataDir = env[DATA_DIR_ENV]
  if (env[PARENT_PID_ENV] && dataDir && !(await secrets.hasSecret(SECRET))) {
    return installationKey(dataDir)
  }
  return (await secrets.getSecret<string>(SECRET)).reveal()
}
