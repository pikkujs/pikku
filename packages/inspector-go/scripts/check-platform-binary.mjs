// Refuses to publish @pikku/inspector-go without every prebuilt binary.
//
//   node scripts/check-platform-binary.mjs   every prebuilt/<target> (prepublishOnly)
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  checkPrebuilt,
  binaryProblem,
} from '../../../scripts/check-prebuilt-binaries.mjs'
import { PLATFORMS } from './platforms.mjs'

export { binaryProblem }

const PKG_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')

const isMain =
  process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const problems = checkPrebuilt({
    pkgDir: PKG_DIR,
    platforms: PLATFORMS,
    executable: 'pikku-inspect',
    missingHint: () =>
      'Run `node scripts/build-go.mjs --all` in packages/inspector-go first.',
  })
  if (problems.length > 0) {
    console.error(problems.join('\n'))
    process.exit(1)
  }
}
