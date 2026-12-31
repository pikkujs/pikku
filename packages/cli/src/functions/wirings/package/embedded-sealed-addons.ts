import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { addonResolutionDirs, findInstalledPackageDir } from '@pikku/inspector'

/** Whether an installed addon says it only runs sealed. Its package description says so. */
export const isSealedPackage = (packageDir: string): boolean => {
  for (const generated of ['dist/.pikku/addon', '.pikku/addon']) {
    try {
      const meta = JSON.parse(
        readFileSync(
          join(packageDir, generated, 'console/pikku-addon-meta.gen.json'),
          'utf8'
        )
      )
      return meta?.package?.extension === 'sealed'
    } catch {
      // Not generated there.
    }
  }
  return false
}

export const sealedRefusal = (packageName: string): string =>
  `${packageName} runs sealed: on its own, never inside an app. Connect it through a host that runs sealed addons, such as the Appi broker.`

/** Every addon an app wires into itself that may only run on its own. */
export const embeddedSealedAddons = (
  rootDir: string,
  wired: Map<string, { package: string; file?: string; remote?: boolean }>
): string[] =>
  [...wired].flatMap(([name, { package: packageName, file, remote }]) => {
    if (remote) return []
    const dir = findInstalledPackageDir(
      addonResolutionDirs(rootDir, file),
      packageName
    )
    return dir && isSealedPackage(dir)
      ? [`Addon '${name}': ${sealedRefusal(packageName)}`]
      : []
  })
