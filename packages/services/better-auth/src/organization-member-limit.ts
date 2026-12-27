/**
 * The member limit stored on an organization: `metadata.memberLimit`, a whole
 * number, or absent for "use the default". `metadata` is JSON text in the
 * database and an object once better-auth has parsed it, so both are read.
 */
export const readOrganizationMemberLimit = (
  metadata: unknown
): number | null => {
  let value: any = metadata
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value)
    } catch {
      return null
    }
  }
  const limit = value?.memberLimit
  return typeof limit === 'number' && Number.isInteger(limit) && limit >= 1
    ? limit
    : null
}

/**
 * A `membershipLimit` for better-auth's `organization()` plugin that honours
 * the limit set on each organization (`setOrganizationMemberLimit` in the admin
 * addon) and falls back to `default` for those without one.
 *
 * ```ts
 * organization({ membershipLimit: organizationMemberLimit({ default: 100 }) })
 * ```
 *
 * The default is also on the function as `defaultLimit`, so the admin addon can
 * report it.
 */
export const organizationMemberLimit = ({
  default: fallback,
}: {
  default: number
}) =>
  Object.assign(
    async (_user: unknown, organization: { metadata?: unknown }) =>
      readOrganizationMemberLimit(organization?.metadata) ?? fallback,
    { defaultLimit: fallback }
  )
