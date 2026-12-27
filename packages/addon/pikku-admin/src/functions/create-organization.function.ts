import { pikkuFunc } from '#pikku/addon/function'
import { createAuthOrganization } from '@pikku/better-auth'
import {
  CreateOrganizationInput,
  CreateOrganizationOutput,
} from '../lib/org.schemas.js'

export const createOrganization = pikkuFunc({
  title: 'Create Organization',
  description:
    'Creates an organization owned by an existing user, through the organization plugin so its owner member is made. Requires the organization plugin.',
  tags: ['admin:orgs'],
  expose: true,
  scopes: ['admin:orgs:manage'],
  input: CreateOrganizationInput,
  output: CreateOrganizationOutput,
  func: async ({ auth }, input) => ({
    organizationId: await createAuthOrganization(auth, input),
  }),
})
