import type { StandardSchemaV1 } from '@standard-schema/spec'
import { pikkuState } from '../../pikku-state.js'

/**
 * Registers the schema an approval gate validates its decision with, under
 * the key the compiled workflow names it by. Generated code calls this for
 * every exported schema a `workflow.approval` uses.
 *
 * @param key - `<module path>#<exported name>`, as the inspector writes it on the approval node.
 * @param schema - The schema itself (zod or any Standard Schema).
 * @param packageName - The addon package; `null` for the app.
 */
export const addWorkflowApprovalSchema = (
  key: string,
  schema: StandardSchemaV1,
  packageName: string | null = null
): void => {
  pikkuState(packageName, 'workflows', 'approvalSchemas').set(key, schema)
}

/** The approval schema registered under `key`, if any. */
export const getWorkflowApprovalSchema = (
  key: string,
  packageName: string | null = null
): StandardSchemaV1 | undefined =>
  pikkuState(packageName, 'workflows', 'approvalSchemas').get(key)
