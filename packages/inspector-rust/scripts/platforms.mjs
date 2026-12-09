// The prebuilt targets @pikku/inspector-rs ships, under
// prebuilt/<platform>-<arch>/pikku-inspect-rs. `platform`/`arch` are Node's
// process.platform/process.arch. Each is built natively on a runner of that
// target (the inspector-rs-build CI job), not cross-compiled, and links glibc
// dynamically. lib/index.ts keeps its own copy of this list; the package test
// fails if the two drift apart.
export const PLATFORMS = [
  { platform: 'darwin', arch: 'arm64' },
  { platform: 'linux', arch: 'x64' },
  { platform: 'linux', arch: 'arm64' },
]

export const targetName = ({ platform, arch }) => `${platform}-${arch}`
