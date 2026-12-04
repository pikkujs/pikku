import { execFileSync } from 'node:child_process'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'

import {
  FRONTEND_SERVER_EXPORT_PATTERN,
  frontendServerExport,
} from '@pikku/deploy'

const SERVER_DIR = 'frontend-server'

const readIfPresent = async (path: string): Promise<string | undefined> => {
  try {
    return await readFile(path, 'utf-8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

/**
 * Builds an ssr frontend's server on its own, for production, and points the
 * asset manifest in `dir` at the result. Does nothing for any other frontend.
 *
 * The server leaves `react` as a bare import, and `bun build` fixes
 * `process.env.NODE_ENV` as `development` unless told otherwise. Defining it on
 * the compile would change what the backend bundle reads too.
 */
export const buildProductionFrontendServer = async (
  dir: string,
  manifestName: string
): Promise<void> => {
  const manifestPath = join(dir, manifestName)
  const manifest = await readIfPresent(manifestPath)
  const match = manifest?.match(FRONTEND_SERVER_EXPORT_PATTERN)
  if (!manifest || !match) return

  const entry = resolve(dir, match[1]!)
  const outDir = join(dir, SERVER_DIR)
  await rm(outDir, { recursive: true, force: true })
  execFileSync(
    'bun',
    [
      'build',
      entry,
      '--target=bun',
      '--define',
      'process.env.NODE_ENV="production"',
      `--outdir=${outDir}`,
    ],
    { stdio: 'pipe' }
  )
  await writeFile(
    manifestPath,
    manifest.replace(match[0], () =>
      frontendServerExport(`./${SERVER_DIR}/${basename(entry)}`)
    ),
    'utf-8'
  )
}
