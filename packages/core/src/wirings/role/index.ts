export { defineServiceAccount } from './define-service-account.js'
export type { ServiceAccountDefinition } from './define-service-account.js'
export { defineSystemRole } from './define-system-role.js'
export {
  flattenSystemRoleDefinitions,
  validateAndBuildSystemRoleDefinitionsMeta,
} from './validate-role-definitions.js'
export type {
  CoreSystemRole,
  CoreSystemRoles,
  SystemRole,
  SystemRoleDefinitionMeta,
  SystemRoleDefinitions,
  SystemRoleDefinitionsMeta,
} from './role.types.js'
