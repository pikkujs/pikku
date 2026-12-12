import { z } from 'zod'

const Person = z.object({ id: z.string(), name: z.string().optional() })

export const OrganizationCore = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  logo: z.string().optional(),
  createdAt: z.string(),
  /** The organization's first owner. */
  createdBy: Person.optional(),
})

export const ListOrganizationsInput = z.object({
  search: z.string().optional(),
})

export const ListOrganizationsOutput = z.object({
  organizations: z.array(
    OrganizationCore.extend({
      members: z.number(),
      /** The effective limit: the organization's own, else the app's default. `null` means no limit. */
      memberLimit: z.number().nullable(),
      /** True when `memberLimit` is the app default rather than one set on the organization. */
      memberLimitIsDefault: z.boolean(),
      teams: z.number(),
      invitesWaiting: z.number(),
    })
  ),
  counts: z.object({
    organizations: z.number(),
    /** Distinct people across all organizations. */
    members: z.number(),
    /** Organizations whose members are at 80% of their limit or more. */
    nearLimit: z.number(),
    invitesWaiting: z.number(),
  }),
  defaultMemberLimit: z.number().nullable(),
  teamsEnabled: z.boolean(),
})

export const GetOrganizationInput = z.object({ organizationId: z.string() })

export const GetOrganizationOutput = z.object({
  organization: OrganizationCore,
  members: z.array(
    z.object({
      memberId: z.string(),
      userId: z.string(),
      name: z.string().optional(),
      email: z.string(),
      role: z.string(),
      createdAt: z.string(),
      lastSignedInAt: z.string().optional(),
    })
  ),
  teams: z.array(
    z.object({ id: z.string(), name: z.string(), members: z.number() })
  ),
  invitations: z.array(
    z.object({
      id: z.string(),
      email: z.string(),
      role: z.string().optional(),
      teamId: z.string().optional(),
      status: z.string(),
      expiresAt: z.string(),
      createdAt: z.string(),
      inviter: Person.optional(),
    })
  ),
  memberLimit: z.number().nullable(),
  memberLimitIsDefault: z.boolean(),
  defaultMemberLimit: z.number().nullable(),
})

export const CreateOrganizationInput = z.object({
  name: z.string(),
  slug: z.string(),
  ownerId: z.string(),
})
export const CreateOrganizationOutput = z.object({ organizationId: z.string() })

export const SetMemberRoleInput = z.object({
  organizationId: z.string(),
  userId: z.string(),
  role: z.string(),
})
export const OrganizationMemberRef = z.object({
  organizationId: z.string(),
  userId: z.string(),
})

export const InviteToOrganizationInput = z.object({
  organizationId: z.string(),
  email: z.string(),
  role: z.string(),
  teamId: z.string().optional(),
})
export const InviteToOrganizationOutput = z.object({
  invitationId: z.string(),
  /** False when the app has no invitation email configured or sending failed; the invitation still exists. */
  emailSent: z.boolean(),
})
export const InvitationRef = z.object({ invitationId: z.string() })
export const ResendInvitationOutput = z.object({
  success: z.boolean(),
  emailSent: z.boolean(),
})

export const SetMemberLimitInput = z.object({
  organizationId: z.string(),
  /** `null` clears the organization's own limit, back to the app default. */
  limit: z.number().int().positive().nullable(),
})

export const CreateTeamInput = z.object({
  organizationId: z.string(),
  name: z.string(),
})
export const CreateTeamOutput = z.object({ teamId: z.string() })
export const GetTeamInput = z.object({ teamId: z.string() })
export const GetTeamOutput = z.object({
  team: z.object({
    id: z.string(),
    name: z.string(),
    organizationId: z.string(),
    organizationName: z.string(),
  }),
  members: z.array(
    z.object({
      userId: z.string(),
      name: z.string().optional(),
      email: z.string(),
      /** Their role in the organization. */
      role: z.string(),
      lastSignedInAt: z.string().optional(),
    })
  ),
})
export const TeamMemberRef = z.object({
  teamId: z.string(),
  userId: z.string(),
})

export const ClientRef = z.object({ clientId: z.string() })

export const ListOAuthClientsOutput = z.object({
  clients: z.array(
    z.object({
      id: z.string(),
      clientId: z.string(),
      name: z.string(),
      uri: z.string().optional(),
      icon: z.string().optional(),
      grantTypes: z.array(z.string()),
      scopes: z.array(z.string()),
      clientCredentialsScopes: z.array(z.string()).optional(),
      owner: z
        .object({
          id: z.string(),
          name: z.string().optional(),
          email: z.string(),
        })
        .optional(),
      disabled: z.boolean(),
      createdAt: z.string(),
      secretSetAt: z.string().optional(),
      lastTokenAt: z.string().optional(),
      liveTokens: z.number(),
    })
  ),
  pendingDevices: z.array(
    z.object({
      id: z.string(),
      clientId: z.string().optional(),
      userCode: z.string(),
      scope: z.string().optional(),
      expiresAt: z.string(),
    })
  ),
})
export const RotateSecretOutput = z.object({ clientSecret: z.string() })
export const RevokeTokensOutput = z.object({ revoked: z.number() })
export const SetClientDisabledInput = z.object({
  clientId: z.string(),
  disabled: z.boolean(),
})
export const SetClientOwnerInput = z.object({
  clientId: z.string(),
  ownerId: z.string(),
})
