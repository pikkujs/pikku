import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { pikkuTwoFactorPolicy } from '../src/two-factor-policy-plugin.js'

const run = async (
  policy: unknown,
  roles: string[],
  {
    twoFactorEnabled = false,
    path = '/sign-in/email',
    returned = { token: 't' },
  } = {}
) => {
  const plugin = pikkuTwoFactorPolicy({
    variables: { get: async () => policy },
    scopeService: { listUserRoles: async () => roles },
  })
  const [hook] = plugin.hooks!.after!
  const matched = hook.matcher({ path } as any)
  if (!matched) {
    return 'unmatched'
  }
  const result: any = await (hook.handler as any)({
    path,
    context: {
      newSession: { user: { id: 'u1', twoFactorEnabled } },
      returned,
    },
  })
  return result
}

const roleRequired = { twoFactor: { required: { roles: ['partner'] } } }

describe('pikkuTwoFactorPolicy', () => {
  test('flags a sign-in by someone the policy applies to, keeping the rest of the response', async () => {
    const result = await run(roleRequired, ['partner'])
    assert.deepEqual(result.response ?? result, {
      token: 't',
      twoFactorSetupRequired: true,
    })
  })

  test('leaves other people, people with two-step on, and other routes alone', async () => {
    assert.equal(await run(roleRequired, ['designer']), undefined)
    assert.equal(
      await run(roleRequired, ['partner'], { twoFactorEnabled: true }),
      undefined
    )
    assert.equal(
      await run({ twoFactor: { required: 'none' } }, ['partner']),
      undefined
    )
    assert.equal(
      await run(roleRequired, ['partner'], { path: '/sign-out' }),
      'unmatched'
    )
  })

  test('a policy it cannot read never blocks sign-in', async () => {
    assert.equal(await run('{nope', ['partner']), undefined)
  })
})
