import { resolve } from 'path'
import { getFileImportRelativePath } from '../../../utils/file-import-path.js'

export type ApprovalSchemaImport = { file: string; name: string }

export const collectApprovalSchemas = (
  workflowMeta: Record<string, unknown>,
  workflowNames: string[]
): Map<string, ApprovalSchemaImport> => {
  const schemas = new Map<string, ApprovalSchemaImport>()
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(visit)
    if (!node || typeof node !== 'object') return
    const step = node as Record<string, any>
    if (
      step.type === 'approval' &&
      typeof step.schemaKey === 'string' &&
      step.schemaImport
    ) {
      schemas.set(step.schemaKey, step.schemaImport)
    }
    Object.values(step).forEach(visit)
  }
  for (const name of workflowNames) visit(workflowMeta[name])
  return schemas
}

export const serializeWorkflowApprovalSchemas = (
  outputPath: string,
  rootDir: string,
  schemas: Map<string, ApprovalSchemaImport>,
  packageMappings: Record<string, string>,
  packageName?: string
) => {
  const entries = [...schemas.entries()].sort(([a], [b]) => a.localeCompare(b))
  if (entries.length === 0) return 'export {}'

  const lines = [
    `import { addWorkflowApprovalSchema } from '@pikku/core/workflow'`,
  ]
  entries.forEach(([, { file, name }], i) => {
    const importPath = getFileImportRelativePath(
      outputPath,
      resolve(rootDir, file),
      packageMappings
    )
    lines.push(`import { ${name} as schema${i} } from '${importPath}'`)
  })
  lines.push('')
  const packageArg = packageName ? `, '${packageName}'` : ''
  entries.forEach(([key], i) => {
    lines.push(`addWorkflowApprovalSchema('${key}', schema${i}${packageArg})`)
  })
  return lines.join('\n')
}
