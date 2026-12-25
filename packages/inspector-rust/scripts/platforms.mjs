// The prebuilt targets @pikku/inspector-rs ships, under
// prebuilt/<platform>-<arch>/pikku-inspect-rs. `platform`/`arch` are Node's
// process.platform/process.arch. The Linux ones are built on their own
// architecture and link glibc dynamically; darwin-arm64 is cross-compiled on
// Linux (the inspector-rs-build CI job). lib/index.ts keeps its own copy of this list; the package test
// fails if the two drift apart.
export const PLATFORMS = [
  { platform: 'darwin', arch: 'arm64' },
  { platform: 'linux', arch: 'x64' },
  { platform: 'linux', arch: 'arm64' },
]

export const targetName = ({ platform, arch }) => `${platform}-${arch}`
