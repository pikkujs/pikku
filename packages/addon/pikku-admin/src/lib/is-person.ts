/**
 * The column a synthetic principal is stamped with on the way in: `virtualUser` by
 * the scenario virtual user plugin. A host that does not wire it has no such column,
 * which is why it is looked up in the schema before it is queried rather than
 * assumed.
 */
export const SYNTHETIC_MARKERS = ['virtualUser'] as const

/**
 * Service accounts created by a host's own sign-in route use an address on the
 * reserved `.internal` top level, which no person can receive mail on. So does the
 * platform's own principal (`platform@pikku.internal`), which `credentialOAuth()`
 * creates to own singleton credentials.
 */
export const SYNTHETIC_EMAIL_SUFFIX = '.internal'

/**
 * Synthetic principals — the platform credential owner, operator service users
 * and agent virtual users — are not people, so they never belong in a directory a
 * human picks from.
 */
export const isPerson = (row: any) =>
  row.virtualUser !== true &&
  !String(row.email ?? '').endsWith(SYNTHETIC_EMAIL_SUFFIX)
