export type ServiceAccountDefinition = {
  name: string
  roles: string[]
  sourceFile?: string
}

/** Declare stage-local automation identities. The inspector reads literal names and roles. */
export const defineServiceAccount = (
  _accounts: Record<string, { roles: readonly string[] }>
): void => {}
