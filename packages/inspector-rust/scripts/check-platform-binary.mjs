// Refuses to publish @pikku/inspector-rs without every prebuilt binary.
//
//   node scripts/check-platform-binary.mjs   every prebuilt/<target> (prepublishOnly)
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkPrebuilt } from '../../../scripts/check-prebuilt-binaries.mjs'
import { PLATFORMS } from './platforms.mjs'

const PKG_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')

export const checkRustBinaries = (pkgDir) =>
  checkPrebuilt({
    pkgDir,
    platforms: PLATFORMS,
    executable: 'pikku-inspect-rs',
    // glibc-linked, unlike the static Go binaries
    allowDynamic: true,
    missingHint: (target) =>
      `CI builds ${target} in the inspector-rs-build job (.github/actions/inspector-rs-build).`,
  })

const isMain =
  process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const problems = checkRustBinaries(PKG_DIR)
  if (problems.length > 0) {
    console.error(problems.join('\n'))
    process.exit(1)
  }
}
