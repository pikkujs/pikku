import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { AUTH_PLUGIN_RECIPES } from '../src/auth-source-edit/recipes.js'
import {
  authPluginsIn,
  readAuthOptions,
  setAuthOptions,
  setAuthPlugin,
  setAuthPluginOption,
} from '../src/auth-source-edit/editor.js'

const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}.txt`, import.meta.url), 'utf8')

const probe = fixture('probe-auth.ts')
const starter = fixture('starter-auth.ts')

const ok = (result: any) => {
  assert.equal(result.ok, true, JSON.stringify(result))
  return result as { ok: true; source: string; changed: boolean }
}
const names = (source: string) =>
  (ok(authPluginsIn(source)) as any).plugins.map((p: any) => p.factory)

describe('authPluginsIn', () => {
  test('lists the probe plugins in order, skipping comments and strings', () => {
    const list = names(probe)
    assert.equal(list[0], 'magicLink')
    assert.ok(list.includes('twoFactor') && list.includes('oauthPopup'))
    assert.ok(list.length >= 28)
  })

  test('works on the starter shape', () => {
    assert.deepEqual(names(starter).slice(0, 2), [
      'pikkuVirtualUser',
      'pikkuBan',
    ])
  })
})

describe('setAuthPlugin', () => {
  test('a round trip on the probe file gives the original back', () => {
    const recipe = AUTH_PLUGIN_RECIPES['bearer']
    const off = ok(setAuthPlugin(probe, recipe, false))
    assert.equal(off.changed, true)
    assert.ok(!names(off.source).includes('bearer'))
    const on = ok(setAuthPlugin(off.source, recipe, true))
    assert.ok(names(on.source).includes('bearer'))
    // Back on, at the end: removing it again restores the off text exactly.
    assert.equal(ok(setAuthPlugin(on.source, recipe, false)).source, off.source)
  })

  test('turning on twice changes nothing', () => {
    const recipe = AUTH_PLUGIN_RECIPES['jwt']
    const once = ok(setAuthPlugin(probe, recipe, false))
    const on = ok(setAuthPlugin(once.source, recipe, true))
    const again = ok(setAuthPlugin(on.source, recipe, true))
    assert.equal(again.changed, false)
    assert.equal(again.source, on.source)
    assert.equal(ok(setAuthPlugin(probe, recipe, true)).changed, false)
  })

  test('turning off something that is not there changes nothing', () => {
    const r = ok(setAuthPlugin(starter, AUTH_PLUGIN_RECIPES['passkey'], false))
    assert.equal(r.changed, false)
  })

  test('off keeps every other entry and comment, and drops unused imports', () => {
    const off = ok(setAuthPlugin(probe, AUTH_PLUGIN_RECIPES['passkey'], false))
    assert.ok(!names(off.source).includes('passkey'))
    assert.ok(!off.source.includes("from '@better-auth/passkey'"))
    assert.ok(
      !off.source.includes('Passkeys (WebAuthn)'),
      'its leading comment goes too'
    )
    assert.ok(
      off.source.includes('API keys owned by a user'),
      'the next entry keeps its comment'
    )
    const before = names(probe).filter((n: string) => n !== 'passkey')
    assert.deepEqual(names(off.source), before)
  })

  test('off keeps a shared import name that is still used', () => {
    // `generateRandomString` is used outside the siwe entry's recipe only inside it, so it goes;
    // `twoFactor` is imported with many names from better-auth/plugins and must keep the others.
    const off = ok(
      setAuthPlugin(probe, AUTH_PLUGIN_RECIPES['two-factor'], false)
    )
    assert.ok(off.source.includes("from 'better-auth/plugins'"))
    assert.ok(
      !/\btwoFactor,/.test(off.source.split("from 'better-auth/plugins'")[0])
    )
    assert.ok(off.source.includes('magicLink'))
  })

  test('on adds the call at the end, the import, and the services it needs', () => {
    const recipe = AUTH_PLUGIN_RECIPES['organization']
    const on = ok(setAuthPlugin(starter, recipe, true))
    assert.equal(on.changed, true)
    assert.ok(names(on.source).includes('organization'))
    assert.equal(names(on.source).at(-1), 'organization')
    assert.match(
      on.source,
      /import \{ organization \} from 'better-auth\/plugins'/
    )
    assert.match(on.source, /async \(\{[^}]*\bemailService\b[^}]*\}\) =>/)
  })

  test('on merges into an existing import from the same module', () => {
    const on = ok(
      setAuthPlugin(probe, AUTH_PLUGIN_RECIPES['oauth-popup'], false)
    )
    const again = ok(
      setAuthPlugin(on.source, AUTH_PLUGIN_RECIPES['oauth-popup'], true)
    )
    const imports = again.source.match(/from 'better-auth\/plugins'/g) ?? []
    assert.equal(imports.length, 1)
    assert.match(again.source, /oauthPopup,/)
  })

  test('every recipe round trips on the starter without breaking the file', () => {
    for (const recipe of Object.values(AUTH_PLUGIN_RECIPES)) {
      if (names(starter).includes(recipe.factory)) continue
      const on = ok(setAuthPlugin(starter, recipe, true))
      assert.ok(names(on.source).includes(recipe.factory), recipe.id)
      const off = ok(setAuthPlugin(on.source, recipe, false))
      assert.deepEqual(names(off.source), names(starter), recipe.id)
    }
  })

  test('refuses an unknown shape with a precise reason', () => {
    const refusal = (source: string) => {
      const r: any = setAuthPlugin(source, AUTH_PLUGIN_RECIPES['bearer'], true)
      assert.equal(r.ok, false)
      return r.reason
    }
    assert.equal(
      refusal('export const auth = betterAuth({ plugins: [] })'),
      'no-factory'
    )
    assert.equal(
      refusal('export const auth = pikkuBetterAuth(async () => ({}))'),
      'no-better-auth-call'
    )
    assert.equal(
      refusal(
        'export const auth = pikkuBetterAuth(async () => betterAuth({ secret: "x" }))'
      ),
      'no-plugins-array'
    )
    assert.equal(
      refusal(
        'const list = []\nexport const auth = pikkuBetterAuth(async () => betterAuth({ plugins: list }))'
      ),
      'no-plugins-array'
    )
    assert.equal(
      refusal(
        'export const auth = pikkuBetterAuth(async () => betterAuth({ plugins: [...base, username()] }))'
      ),
      'spread-entry'
    )
    assert.equal(
      refusal(
        'export const a = pikkuBetterAuth(async () => betterAuth({ plugins: [] }))\nexport const b = pikkuBetterAuth(async () => betterAuth({ plugins: [] }))'
      ),
      'ambiguous'
    )
  })

  test('is not fooled by plugin-looking text in strings, comments and templates', () => {
    const source = `import { betterAuth } from 'better-auth'
export const auth = pikkuBetterAuth(async ({ secrets }) => {
  const note = 'plugins: [ bearer() ]'
  // plugins: [ jwt() ]
  const tpl = \`\${'x'} plugins: [ ]\`
  return betterAuth({
    plugins: [
      username(),
    ],
  })
})
`
    assert.deepEqual(names(source), ['username'])
    const on = ok(setAuthPlugin(source, AUTH_PLUGIN_RECIPES['bearer'], true))
    assert.deepEqual(names(on.source), ['username', 'bearer'])
  })
})

describe('setAuthPluginOption', () => {
  test('changes an existing option, idempotently', () => {
    const first = ok(
      setAuthPluginOption(
        probe,
        'twoFactor',
        ['accountLockout'],
        '{ enabled: true, maxFailedAttempts: 3, durationSeconds: 60 }'
      )
    )
    assert.equal(first.changed, true)
    assert.match(first.source, /maxFailedAttempts: 3/)
    const second = ok(
      setAuthPluginOption(
        first.source,
        'twoFactor',
        'accountLockout',
        '{ enabled: true, maxFailedAttempts: 3, durationSeconds: 60 }'
      )
    )
    assert.equal(second.changed, false)
  })

  test('adds a missing option, including nested ones', () => {
    const r = ok(
      setAuthPluginOption(probe, 'organization', ['membershipLimit'], '25')
    )
    assert.match(r.source, /membershipLimit: 25/)
    const nested = ok(
      setAuthPluginOption(probe, 'twoFactor', ['otpOptions', 'digits'], '8')
    )
    assert.match(nested.source, /digits: 8/)
    assert.deepEqual(names(nested.source), names(probe))
  })

  test('fills in the options of a plugin called with none', () => {
    const r = ok(setAuthPluginOption(probe, 'pikkuBan', ['message'], "'Nope'"))
    assert.match(r.source, /pikkuBan\(\{ message: 'Nope' \}\)/)
  })

  test('refuses options that are not an object literal, and unknown plugins', () => {
    const source = `export const auth = pikkuBetterAuth(async () => betterAuth({ plugins: [ organization(opts) ] }))`
    const r: any = setAuthPluginOption(
      source,
      'organization',
      ['membershipLimit'],
      '5'
    )
    assert.equal(r.reason, 'options-not-object')
    const none: any = setAuthPluginOption(source, 'jwt', ['x'], '1')
    assert.equal(none.reason, 'not-found')
  })
})

describe('readAuthOptions and setAuthOptions', () => {
  const read = (source: string, target: any, paths: string[]) => {
    const r: any = readAuthOptions(source, target, paths)
    assert.equal(r.ok, true, JSON.stringify(r))
    return r.values
  }

  test('reads literals, code and missing options', () => {
    const v = read(probe, {}, [
      'emailAndPassword.disableSignUp',
      'session.cookieCache.maxAge',
      'session.cookieCache.enabled',
      'rateLimit.max',
    ])
    assert.deepEqual(v['emailAndPassword.disableSignUp'], {
      set: true,
      value: true,
    })
    assert.deepEqual(v['session.cookieCache.maxAge'], {
      set: true,
      source: 'SESSION_COOKIE_CACHE_MAX_AGE',
    })
    assert.deepEqual(v['session.cookieCache.enabled'], {
      set: true,
      value: true,
    })
    assert.deepEqual(v['rateLimit.max'], { set: false })
    const tf = read(probe, { plugin: 'twoFactor' }, [
      'issuer',
      'accountLockout.maxFailedAttempts',
    ])
    assert.deepEqual(tf.issuer, { set: true, value: 'Studio probe app' })
    assert.equal(tf['accountLockout.maxFailedAttempts'].value, 5)
  })

  test('sets, creates nested objects, and is idempotent', () => {
    const changes = { 'rateLimit.max': 50, 'session.expiresIn': 3600 }
    const once: any = setAuthOptions(probe, {}, changes)
    assert.equal(once.ok, true, JSON.stringify(once))
    assert.equal(once.changed, true)
    assert.match(once.source, /rateLimit: \{ max: 50 \}/)
    assert.match(once.source, /expiresIn: 3600/)
    const twice: any = setAuthOptions(once.source, {}, changes)
    assert.equal(twice.changed, false)
    assert.equal(twice.source, once.source)
    assert.deepEqual(
      read(once.source, {}, ['rateLimit.max', 'session.expiresIn']),
      {
        'rateLimit.max': { set: true, value: 50 },
        'session.expiresIn': { set: true, value: 3600 },
      }
    )
  })

  test('undefined removes an option and tidies the objects it leaves empty', () => {
    const on: any = setAuthOptions(probe, {}, { 'rateLimit.max': 50 })
    const off: any = setAuthOptions(
      on.source,
      {},
      { 'rateLimit.max': undefined }
    )
    assert.equal(off.ok, true, JSON.stringify(off))
    assert.equal(off.source, probe)
    const none: any = setAuthOptions(probe, {}, { 'rateLimit.max': undefined })
    assert.equal(none.changed, false)
  })

  test('changes a plugin option and creates one on a plugin called with none', () => {
    const r: any = setAuthPluginTarget()
    assert.match(r.source, /membershipLimit: 25/)
    const ban: any = setAuthOptions(
      probe,
      { plugin: 'pikkuBan' },
      { message: 'Nope' }
    )
    assert.match(ban.source, /pikkuBan\(\{ message: 'Nope' \}\)/)
    const lock: any = setAuthOptions(
      probe,
      { plugin: 'twoFactor' },
      { 'accountLockout.maxFailedAttempts': 3 }
    )
    assert.match(lock.source, /maxFailedAttempts: 3/)
    assert.deepEqual(names(lock.source), names(probe))
    function setAuthPluginTarget() {
      return setAuthOptions(
        probe,
        { plugin: 'organization' },
        { membershipLimit: 25 }
      )
    }
  })

  test('refuses to overwrite or remove code, and to write inside a non-object', () => {
    const over: any = setAuthOptions(
      probe,
      {},
      { 'session.cookieCache.maxAge': 3600 }
    )
    assert.equal(over.ok, false)
    assert.equal(over.reason, 'not-literal')
    const gone: any = setAuthOptions(
      probe,
      {},
      { 'session.cookieCache.maxAge': undefined }
    )
    assert.equal(gone.reason, 'not-literal')
    const source =
      'export const a = pikkuBetterAuth(async () => betterAuth({ session: shared, plugins: [] }))'
    const inner: any = setAuthOptions(source, {}, { 'session.expiresIn': 5 })
    assert.equal(inner.reason, 'options-not-object')
    const noPlugin: any = setAuthOptions(
      probe,
      { plugin: 'passkeyX' },
      { rpName: 'x' }
    )
    assert.equal(noPlugin.reason, 'not-found')
  })

  test('strings and arrays are written as literals', () => {
    const r: any = setAuthOptions(
      probe,
      {},
      { trustedOrigins: ['https://a.example', "https://b's.example"] }
    )
    assert.equal(r.ok, true)
    assert.deepEqual(
      read(r.source, {}, ['trustedOrigins']).trustedOrigins.value,
      ['https://a.example', "https://b's.example"]
    )
  })
})
