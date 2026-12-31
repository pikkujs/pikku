import { NotFoundError, NotImplementedError } from '@pikku/core/errors'
import { pikkuFunc } from '#pikku/addon/function'
import { verifyScopes } from '@pikku/core/scope'
import { countAuthTwoFactorBackupCodes } from '@pikku/better-auth'
import { GetUserInput, GetUserOutput } from '../lib/user.schemas.js'
import {
  detectFeatures,
  lockedUntilOf,
  ownerNames,
  readSignInPolicy,
  returnedAdditionalFields,
  safeFindMany,
  summarize,
  toIso,
  toUserRow,
} from '../lib/people.js'

export const getUser = pikkuFunc({
  title: 'Get User',
  description:
    'Everything the directory knows about one user: their roles and direct scopes, live sessions (never the token), two-step state, passkeys, linked sign-in methods, organizations and teams, API keys, and for a machine user its owner. Sections for a plugin the app does not have are left out.',
  tags: ['admin:users'],
  expose: true,
  scopes: ['admin:users:list'],
  input: GetUserInput,
  output: GetUserOutput,
  func: async ({ auth, scopeService, variables }, { userId }, { session }) => {
    // Roles and direct scopes are `admin:scopes:read` material.
    verifyScopes(['admin:scopes:read'], session)
    if (!auth) {
      throw new NotImplementedError(
        'User management requires better-auth to be wired'
      )
    }
    const ctx = await (await auth()).$context
    const features = detectFeatures(ctx)
    const policy = await readSignInPolicy(variables)
    const now = Date.now()

    const row = await ctx.adapter.findOne({
      model: 'user',
      where: [{ field: 'id', value: userId }],
    })
    if (!row) {
      throw new NotFoundError('User not found')
    }

    const [summary] = await summarize(
      ctx,
      [row],
      { features, policy, scopeService },
      now
    )
    const owners = await ownerNames(ctx, [summary])
    const user = toUserRow(summary, {
      additionalFields: returnedAdditionalFields(ctx),
      owners,
      includeRoles: true,
      features,
    })

    const [sessionRows, accountRows] = await Promise.all([
      safeFindMany(ctx, {
        model: 'session',
        where: [{ field: 'userId', value: userId }],
        sortBy: { field: 'updatedAt', direction: 'desc' },
        limit: 100,
      }),
      ctx.internalAdapter.findAccounts(userId).catch(() => [] as any[]),
    ])

    const directScopes = scopeService
      ? await scopeService.listUserScopes(userId)
      : []

    let twoFactor
    if (features.twoFactor) {
      const [twoFactorRow] = await safeFindMany(ctx, {
        model: 'twoFactor',
        where: [{ field: 'userId', value: userId }],
        limit: 1,
      })
      const lockedUntil = lockedUntilOf(twoFactorRow, now)
      twoFactor = {
        enabled: row.twoFactorEnabled === true,
        backupCodesLeft: twoFactorRow
          ? await countAuthTwoFactorBackupCodes(ctx, twoFactorRow.backupCodes)
          : undefined,
        lockedUntil: lockedUntil
          ? new Date(lockedUntil).toISOString()
          : undefined,
        failedAttempts: twoFactorRow?.failedVerificationCount ?? undefined,
      }
    }

    let passkeys
    if (features.passkeys) {
      const rows = await safeFindMany(ctx, {
        model: 'passkey',
        where: [{ field: 'userId', value: userId }],
        limit: 100,
      })
      passkeys = rows.map((passkey) => ({
        id: passkey.id,
        name: passkey.name ?? undefined,
        deviceType: passkey.deviceType ?? undefined,
        createdAt: toIso(passkey.createdAt),
      }))
    }

    let organizations
    if (features.organizations) {
      const members = await safeFindMany(ctx, {
        model: 'member',
        where: [{ field: 'userId', value: userId }],
        limit: 500,
      })
      const orgIds = members.map((member) => member.organizationId)
      const [orgs, teamMembers] = await Promise.all([
        orgIds.length
          ? safeFindMany(ctx, {
              model: 'organization',
              where: [{ field: 'id', operator: 'in', value: orgIds }],
              limit: orgIds.length,
            })
          : [],
        safeFindMany(ctx, {
          model: 'teamMember',
          where: [{ field: 'userId', value: userId }],
          limit: 1000,
        }),
      ])
      const teamIds = teamMembers.map((teamMember) => teamMember.teamId)
      const teams = teamIds.length
        ? await safeFindMany(ctx, {
            model: 'team',
            where: [{ field: 'id', operator: 'in', value: teamIds }],
            limit: teamIds.length,
          })
        : []
      organizations = members.flatMap((member) => {
        const org = orgs.find(
          (candidate) => candidate.id === member.organizationId
        )
        return org
          ? [
              {
                id: org.id,
                name: org.name,
                slug: org.slug,
                role: member.role,
                teams: teams
                  .filter((team) => team.organizationId === org.id)
                  .map((team) => ({ id: team.id, name: team.name })),
              },
            ]
          : []
      })
    }

    let apiKeys
    if (features.apiKeys) {
      const rows = await safeFindMany(ctx, {
        model: 'apikey',
        where: [{ field: 'referenceId', value: userId }],
        sortBy: { field: 'createdAt', direction: 'desc' },
        limit: 200,
      })
      apiKeys = rows.map((key) => ({
        id: key.id,
        name: key.name ?? undefined,
        start: key.start ?? undefined,
        prefix: key.prefix ?? undefined,
        createdAt: toIso(key.createdAt) ?? new Date(0).toISOString(),
        lastRequest: toIso(key.lastRequest),
        expiresAt: toIso(key.expiresAt),
        enabled: key.enabled !== false,
        rateLimitMax: key.rateLimitMax ?? undefined,
        rateLimitTimeWindow: key.rateLimitTimeWindow ?? undefined,
      }))
    }

    const ownerRow = row.machineOwnerId
      ? owners.get(row.machineOwnerId)
      : undefined

    return {
      user,
      roles: [...summary.roles].sort(),
      directScopes: [...directScopes].sort(),
      sessions: sessionRows
        .filter((s) => (new Date(s.expiresAt).getTime() || 0) > now)
        .map((s) => ({
          id: s.id,
          userAgent: s.userAgent ?? undefined,
          ipAddress: s.ipAddress ?? undefined,
          createdAt: toIso(s.createdAt)!,
          updatedAt: toIso(s.updatedAt)!,
          expiresAt: toIso(s.expiresAt)!,
        })),
      twoFactor,
      passkeys,
      accounts: accountRows.map((account: any) => ({
        providerId: account.providerId,
        createdAt: toIso(account.createdAt) ?? new Date(0).toISOString(),
      })),
      organizations,
      apiKeys,
      owner: ownerRow
        ? {
            id: ownerRow.id,
            name: ownerRow.name ?? undefined,
            email: ownerRow.email,
          }
        : undefined,
    }
  },
})
