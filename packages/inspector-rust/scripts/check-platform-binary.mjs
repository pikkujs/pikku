// Refuses to publish @pikku/inspector-rs without every prebuilt binary.
//
//   node scripts/check-platform-binary.mjs   every prebuilt/<target> (prepublishOnly)
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkPrebuilt } from '../../../scripts/check-prebuilt-binaries.mjs'
import { PLATFORMS } from './platforms.mjs'

const PKG_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')

const isMain =
  process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const problems = checkPrebuilt({
    pkgDir: PKG_DIR,
    platforms: PLATFORMS,
    executable: 'pikku-inspect-rs',
    // glibc-linked, unlike the static Go binaries
    allowDynamic: true,
    missingHint: (target) =>
      `Build it with \`cargo build --release\` in packages/inspector-rust on a ${target} machine (CI: inspector-rs-build).`,
  })
  if (problems.length > 0) {
    console.error(problems.join('\n'))
    process.exit(1)
  }
}
