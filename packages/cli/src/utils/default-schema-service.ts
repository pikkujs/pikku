import type { DefaultSchemaService } from '../functions/wirings/setup/serialize-setup-types.js'
import { resolveFromProject } from './resolve-from-project.js'

const SCHEMA_PACKAGES: DefaultSchemaService[] = [
  { name: 'CFWorkerSchemaService', from: '@pikku/schema-cfworker' },
  { name: 'AjvSchemaService', from: '@pikku/schema-ajv' },
]

/**
 * The schema service the generated `pikkuServices` builds when the host passed
 * none: the first schema package the project resolves, `@pikku/schema-cfworker`
 * before `@pikku/schema-ajv` because it runs on every runtime.
 */
export const findDefaultSchemaService = (
  rootDir: string
): DefaultSchemaService | undefined =>
  SCHEMA_PACKAGES.find(({ from }) =>
    resolveFromProject(rootDir, `${from}/package.json`)
  )
