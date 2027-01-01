import { getFileImportRelativePath } from '../../../utils/file-import-path.js'

export interface PackageFactoryInfo {
  file: string
  variable: string
}

export interface CredentialMetaForPackage {
  name: string
  displayName: string
  type: 'singleton' | 'wire'
  oauth2?: boolean
}

export const serializePackageFactories = (
  outputPath: string,
  packageName: string,
  configFactory: PackageFactoryInfo | undefined,
  singletonServicesFactory: PackageFactoryInfo | undefined,
  wireServicesFactory: PackageFactoryInfo | undefined,
  packageMappings: Record<string, string> = {},
  credentialsMeta?: Record<string, CredentialMetaForPackage>,
  requiredParentServices?: string[],
  declaredSecrets?: string[],
  declaredVariables?: string[],
  bindNamedServices?: string,
  registrations?: string
) => {
  const imports: string[] = [`import { pikkuState } from '@pikku/core/state'`]

  const factoryEntries: string[] = []

  if (configFactory) {
    const filePath = getFileImportRelativePath(
      outputPath,
      configFactory.file,
      packageMappings
    )
    imports.push(
      `import { ${configFactory.variable} as createConfig } from '${filePath}'`
    )
    factoryEntries.push(`  createConfig,`)
  }

  if (singletonServicesFactory) {
    const filePath = getFileImportRelativePath(
      outputPath,
      singletonServicesFactory.file,
      packageMappings
    )
    imports.push(
      `import { ${singletonServicesFactory.variable} as createSingletonServices } from '${filePath}'`
    )
    factoryEntries.push(`  createSingletonServices,`)
  }

  if (wireServicesFactory) {
    const filePath = getFileImportRelativePath(
      outputPath,
      wireServicesFactory.file,
      packageMappings
    )
    imports.push(
      `import { ${wireServicesFactory.variable} as createWireServices } from '${filePath}'`
    )
    factoryEntries.push(`  createWireServices,`)
  }

  // Without a factory its functions still read what it declares, and may read
  // nothing that is not declared here.
  if (
    factoryEntries.length === 0 &&
    !bindNamedServices &&
    !registrations &&
    !declaredSecrets?.length &&
    !declaredVariables?.length &&
    !Object.keys(credentialsMeta ?? {}).length
  ) {
    return null
  }

  const factoriesLine = factoryEntries.length
    ? `
pikkuState('${packageName}', 'package', 'factories', {
${factoryEntries.join('\n')}
})
`
    : ''

  const bindNamedServicesLine = bindNamedServices
    ? `\npikkuState('${packageName}', 'package', 'bindNamedServices', ${bindNamedServices})\n`
    : ''

  const registrationLine = registrations
    ? `\npikkuState('${packageName}', 'package', 'primitives', ${registrations})\n`
    : ''

  const credentialsLine =
    credentialsMeta && Object.keys(credentialsMeta).length > 0
      ? `\npikkuState('${packageName}', 'package', 'credentialsMeta', ${JSON.stringify(credentialsMeta)})\n`
      : ''

  const requiredParentServicesLine =
    requiredParentServices && requiredParentServices.length > 0
      ? `\npikkuState('${packageName}', 'package', 'requiredParentServices', ${JSON.stringify(requiredParentServices)})\n`
      : ''

  const declaredSecretsLine = declaredSecrets
    ? `\npikkuState('${packageName}', 'package', 'declaredSecrets', ${JSON.stringify(declaredSecrets)})\n`
    : ''

  const declaredVariablesLine = declaredVariables
    ? `\npikkuState('${packageName}', 'package', 'declaredVariables', ${JSON.stringify(declaredVariables)})\n`
    : ''

  return `${imports.join('\n')}
${factoriesLine}${bindNamedServicesLine}${registrationLine}${credentialsLine}${requiredParentServicesLine}${declaredSecretsLine}${declaredVariablesLine}`
}
