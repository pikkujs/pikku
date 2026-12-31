export type ServiceAccountDefinition = {
  name: string
  roles: string[]
  apiKeys?: boolean
  oauth?: boolean
  sourceFile?: string
}

/**
 * Declare stage-local automation identities. The inspector reads literal names and roles.
 *
 * @example snippet: financeServiceAccount
 */
export const defineServiceAccount = (
  _accounts: Record<
    string,
    { roles: readonly string[]; apiKeys?: boolean; oauth?: boolean }
  >
): void => {}
