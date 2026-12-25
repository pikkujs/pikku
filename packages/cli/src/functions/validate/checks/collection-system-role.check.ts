import { pikkuCheck } from '@pikku/core/check'

/** The grants that cover every collection, including collections added later. */
const WHOLE_COLLECTIONS = new Set(['collections', 'collections:*'])

/**
 * `collections` is for super admins. A system role ships with the product, so one that
 * holds the whole tree hands every collection, including every later one, to
 * whoever is given the role.
 */
export const collectionSystemRole = pikkuCheck({
  title: 'No system role holds every collection',
  scope: 'package',
  applies: ({ files }) => files.exists('db/collections.ts'),
  func: ({ meta }, _data, { report }) => {
    for (const [name, role] of Object.entries(meta.roles)) {
      if (!role.scopes?.some((scope) => WHOLE_COLLECTIONS.has(scope))) continue
      report.warn('collection-system-role', {
        message: `The system role '${name}' holds 'collections', every collection including the ones added later`,
        path: '.pikku/scopes/pikku-roles-meta.gen.json',
        fix: "Grant the collections the role needs, such as 'collections:offering:read', and keep 'collections' for a super admin you grant it to directly",
      })
    }
  },
})
