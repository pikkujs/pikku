// Only Publish's approved runner outage path may omit darwin-arm64.
//
//   node scripts/check-platform-binary.mjs   every prebuilt/<target> (prepublishOnly)
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkPrebuilt } from '../../../scripts/check-prebuilt-binaries.mjs'
import { PLATFORMS, targetName } from './platforms.mjs'

const PKG_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')

export const checkRustBinaries = (pkgDir, env) =>
  checkPrebuilt({
    pkgDir,
    platforms:
      env.PIKKU_APPROVED_MACOS_RUST_SKIP === 'true'
        ? PLATFORMS.filter((target) => targetName(target) !== 'darwin-arm64')
        : PLATFORMS,
    executable: 'pikku-inspect-rs',
    // glibc-linked, unlike the static Go binaries
    allowDynamic: true,
    missingHint: (target) =>
      `Build it with \`cargo build --release\` in packages/inspector-rust on a ${target} machine (CI: inspector-rs-build).`,
  })

const isMain =
  process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  // eslint-disable-next-line node/no-process-env -- npm prepublishOnly entry point
  const problems = checkRustBinaries(PKG_DIR, process.env)
  if (problems.length > 0) {
    console.error(problems.join('\n'))
    process.exit(1)
  }
}
