import { BadRequestError } from '@pikku/core/errors'
/**
 * The variable an application's sign-in policy is stored under.
 *
 * A Pikku variable rather than better-auth options, so an operator can change
 * who must use two-step sign-in without a deploy, and the admin addon and the
 * enforcing plugin read the same value.
 */
export const SIGN_IN_POLICY_VARIABLE = 'PIKKU_SIGN_IN_POLICY'

/** Who must use two-step sign-in. */
export type TwoFactorRequirement = 'none' | 'everyone' | { roles: string[] }

/** An application's sign-in policy. */
export interface SignInPolicy {
  twoFactor: { required: TwoFactorRequirement }
  organizations?: { defaultMemberLimit?: number }
}

/** The policy of an application that has set none: nothing is required. */
export const DEFAULT_SIGN_IN_POLICY: SignInPolicy = {
  twoFactor: { required: 'none' },
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const parseRequirement = (value: unknown): TwoFactorRequirement => {
  if (value === undefined || value === null || value === 'none') {
    return 'none'
  }
  if (value === 'everyone') {
    return 'everyone'
  }
  if (isRecord(value) && Array.isArray(value.roles)) {
    const roles = value.roles.filter(
      (role): role is string => typeof role === 'string' && role !== ''
    )
    if (roles.length !== value.roles.length) {
      throw new BadRequestError(
        'twoFactor.required.roles must be a list of role names'
      )
    }
    return { roles: [...new Set(roles)] }
  }
  throw new BadRequestError(
    "twoFactor.required must be 'none', 'everyone' or { roles: string[] }"
  )
}

/**
 * Validates a policy and returns it in canonical form. Throws on anything that
 * is not one — used when an operator sets the policy, so a typo is refused
 * rather than stored.
 */
export const validateSignInPolicy = (input: unknown): SignInPolicy => {
  if (!isRecord(input)) {
    throw new BadRequestError('The sign-in policy must be an object')
  }
  const twoFactor = input.twoFactor
  if (twoFactor !== undefined && !isRecord(twoFactor)) {
    throw new BadRequestError('twoFactor must be an object')
  }
  const policy: SignInPolicy = {
    twoFactor: {
      required: parseRequirement(
        isRecord(twoFactor) ? twoFactor.required : undefined
      ),
    },
  }
  const organizations = input.organizations
  if (organizations !== undefined) {
    if (!isRecord(organizations)) {
      throw new BadRequestError('organizations must be an object')
    }
    const limit = organizations.defaultMemberLimit
    if (limit !== undefined) {
      if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1) {
        throw new BadRequestError(
          'organizations.defaultMemberLimit must be a positive whole number'
        )
      }
      policy.organizations = { defaultMemberLimit: limit }
    } else {
      policy.organizations = {}
    }
  }
  return policy
}

/**
 * Reads a stored policy, tolerating what a variable can hold: a JSON string, an
 * object, or nothing. Anything unreadable falls back to the default (nothing
 * required) — a corrupt value must never lock people out or take sign-in down.
 */
export const parseSignInPolicy = (stored: unknown): SignInPolicy => {
  if (stored === undefined || stored === null || stored === '') {
    return DEFAULT_SIGN_IN_POLICY
  }
  try {
    const value = typeof stored === 'string' ? JSON.parse(stored) : stored
    return validateSignInPolicy(value)
  } catch {
    return DEFAULT_SIGN_IN_POLICY
  }
}

/** Whether someone holding `roles` must use two-step sign-in under `policy`. */
export const mustUseTwoFactor = (
  policy: SignInPolicy,
  roles: readonly string[]
): boolean => {
  const required = policy.twoFactor.required
  if (required === 'none') {
    return false
  }
  if (required === 'everyone') {
    return true
  }
  return required.roles.some((role) => roles.includes(role))
}
