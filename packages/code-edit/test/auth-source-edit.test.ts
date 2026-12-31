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

/** Every edited output must still be valid TypeScript. */
const parses = (source: string) => {
  new Bun.Transpiler({ loader: 'ts' }).transformSync(source)
}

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
    assert.match(on.source, /async \(\{[^}]*\bmessaging\b[^}]*\}\) =>/)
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
  test('sets a known setting with a plain value, idempotently', () => {
    const first = ok(
      setAuthPluginOption(
        probe,
        'twoFactor',
        'accountLockout.maxFailedAttempts',
        3
      )
    )
    assert.equal(first.changed, true)
    assert.match(first.source, /maxFailedAttempts: 3/)
    const again = ok(
      setAuthPluginOption(
        first.source,
        'twoFactor',
        ['accountLockout', 'maxFailedAttempts'],
        3
      )
    )
    assert.equal(again.changed, false)
  })

  test('fills a template setting from the recipe', () => {
    const r = ok(
      setAuthPluginOption(probe, 'organization', 'membershipLimit', 25)
    )
    assert.match(
      r.source,
      /membershipLimit: organizationMemberLimit\(\{ default: 25 \}\)/
    )
    const again = ok(
      setAuthPluginOption(r.source, 'organization', 'membershipLimit', 40)
    )
    assert.match(again.source, /organizationMemberLimit\(\{ default: 40 \}\)/)
    const read: any = readAuthOptions(
      again.source,
      { plugin: 'organization' },
      ['membershipLimit']
    )
    assert.equal(read.values.membershipLimit.value, 40)
    parses(again.source)
  })

  test('refuses what is not a known setting, and names that are not names', () => {
    const unknown: any = setAuthPluginOption(
      probe,
      'twoFactor',
      'otpOptions.digits',
      8
    )
    assert.equal(unknown.reason, 'unknown-option')
    const injected: any = setAuthPluginOption(
      probe,
      'twoFactor',
      'issuer: (process.exit(), 1), x',
      'a'
    )
    assert.equal(injected.reason, 'unknown-option')
    const injectedCore: any = setAuthOptions(
      probe,
      {},
      { 'rateLimit.max, evil': 1 }
    )
    assert.equal(injectedCore.reason, 'unknown-option')
    const none: any = setAuthPluginOption(starter, 'passkey', 'rpName', 'x')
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
    assert.match(
      r.source,
      /membershipLimit: organizationMemberLimit\(\{ default: 25 \}\)/
    )
    const ban: any = setAuthOptions(
      probe,
      { plugin: 'pikkuBan' },
      { message: 'Nope' }
    )
    assert.equal(ban.reason, 'unknown-option')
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

  test('reads whole numbers multiplied as their value, and replaces them', () => {
    const source = (window: string) =>
      `export const a = pikkuBetterAuth(async () => betterAuth({ rateLimit: { window: ${window} }, plugins: [] }))`
    const read = (window: string): any =>
      (readAuthOptions(source(window), {}, ['rateLimit.window']) as any).values[
        'rateLimit.window'
      ]
    assert.equal(read('60 * 60').value, 3600)
    assert.equal(read('86_400').value, 86400)
    assert.equal(read('24*60 * 60').value, 86400)
    for (const code of ['60 * MINUTE', '60 + 60', '60 ** 2', '-1 * 60'])
      assert.equal(read(code).source, code)
    const set: any = setAuthOptions(
      source('60 * 60'),
      {},
      { 'rateLimit.window': 60 }
    )
    assert.match(set.source, /window: 60 \}/)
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
      starter,
      { plugin: 'passkey' },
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

describe('edits keep the file valid', () => {
  test('a trailing comment after the last entry keeps its comma before the comment', () => {
    const source = `export const a = pikkuBetterAuth(async () => betterAuth({
  plugins: [
    username() // keep me
  ],
}))
`
    const on = ok(setAuthPlugin(source, AUTH_PLUGIN_RECIPES['bearer'], true))
    assert.match(on.source, /username\(\),? \/\/ keep me/)
    assert.ok(!on.source.includes('// keep me,'))
    parses(on.source)
    assert.deepEqual(names(on.source), ['username', 'bearer'])
  })

  test('strings with line separators and carriage returns are escaped', () => {
    const value = "a\r\nb\u2028c\u2029d'e\\f"
    const r: any = setAuthOptions(
      probe,
      { plugin: 'twoFactor' },
      { issuer: value }
    )
    assert.equal(r.ok, true, JSON.stringify(r))
    parses(r.source)
    const back: any = readAuthOptions(r.source, { plugin: 'twoFactor' }, [
      'issuer',
    ])
    assert.equal(back.values.issuer.value, value)
  })

  test('every on, off and option edit of the probe file still parses', () => {
    for (const recipe of Object.values(AUTH_PLUGIN_RECIPES)) {
      const off = ok(setAuthPlugin(probe, recipe, false))
      parses(off.source)
      parses(ok(setAuthPlugin(off.source, recipe, true)).source)
      parses(ok(setAuthPlugin(starter, recipe, true)).source)
    }
    parses(
      (
        setAuthOptions(
          probe,
          {},
          { 'session.expiresIn': 5, 'rateLimit.max': 9 }
        ) as any
      ).source
    )
  })

  test('turning a plugin off removes every duplicate entry', () => {
    const source = `export const a = pikkuBetterAuth(async () => betterAuth({
  plugins: [
    bearer(),
    username(),
    bearer(),
  ],
}))
`
    const off = ok(setAuthPlugin(source, AUTH_PLUGIN_RECIPES['bearer'], false))
    assert.deepEqual(names(off.source), ['username'])
    parses(off.source)
  })
})

describe('values, templates and imports', () => {
  test('values are checked against the setting', () => {
    const bad = (path: string, value: unknown, plugin?: string) =>
      (
        setAuthOptions(probe, plugin ? { plugin } : {}, {
          [path]: value,
        }) as any
      ).reason
    assert.equal(bad('membershipLimit', 'x', 'organization'), 'invalid-value')
    assert.equal(bad('membershipLimit', -5, 'organization'), 'invalid-value')
    assert.equal(bad('membershipLimit', 1.5, 'organization'), 'invalid-value')
    assert.equal(bad('membershipLimit', true, 'organization'), 'invalid-value')
    assert.equal(bad('rateLimit.max', '5'), 'invalid-value')
    assert.equal(bad('rateLimit.enabled', 'yes'), 'invalid-value')
    assert.equal(bad('trustedOrigins', 5), 'invalid-value')
    assert.equal(bad('trustedOrigins', [1]), 'invalid-value')
    assert.equal(bad('creatorRole', 'wizard', 'organization'), 'invalid-value')
    assert.equal(
      ok(
        setAuthOptions(
          probe,
          { plugin: 'organization' },
          { creatorRole: 'admin' }
        )
      ).changed,
      true
    )
  })

  test('a value with $ patterns is written as is', () => {
    const r = ok(
      setAuthOptions(probe, { plugin: 'twoFactor' }, { issuer: "a$'b$&c$`d" })
    )
    parses(r.source)
    const back: any = readAuthOptions(r.source, { plugin: 'twoFactor' }, [
      'issuer',
    ])
    assert.equal(back.values.issuer.value, "a$'b$&c$`d")
  })

  test('a template setting brings its import, once', () => {
    const r = ok(
      setAuthOptions(probe, { plugin: 'organization' }, { membershipLimit: 30 })
    )
    assert.match(
      r.source,
      /organizationMemberLimit,?\s*\n?\s*(pikkuMachineUser|\})|organizationMemberLimit/
    )
    assert.equal(
      (
        r.source.match(
          /import[^;]*organizationMemberLimit[^;]*from '@pikku\/better-auth'/gs
        ) ?? []
      ).length,
      1
    )
    const again = ok(
      setAuthOptions(
        r.source,
        { plugin: 'organization' },
        { membershipLimit: 31 }
      )
    )
    assert.equal(
      (again.source.match(/organizationMemberLimit,/g) ?? []).length +
        (again.source.match(/\{ organizationMemberLimit \}/g) ?? []).length,
      1
    )
    // every name the call uses is imported or declared in the file
    for (const name of ['organizationMemberLimit']) {
      assert.ok(
        new RegExp(`import[^;]*\\b${name}\\b[^;]*from`, 's').test(again.source)
      )
    }
    parses(again.source)
  })

  test('turning a plugin off takes its trailing comment too', () => {
    const source = `export const a = pikkuBetterAuth(async () => betterAuth({
  plugins: [
    username(), // handles
    bearer() // last one
  ],
}))
`
    const off = ok(setAuthPlugin(source, AUTH_PLUGIN_RECIPES['bearer'], false))
    assert.ok(!off.source.includes('last one'))
    const off2 = ok(
      setAuthPlugin(source, AUTH_PLUGIN_RECIPES['username'], false)
    )
    assert.ok(!off2.source.includes('handles'))
    parses(off.source)
    parses(off2.source)
  })
})

describe('organization teams.enabled', () => {
  test('is a known boolean setting, read from the probe file and written both ways', () => {
    const read: any = readAuthOptions(probe, { plugin: 'organization' }, [
      'teams.enabled',
    ])
    assert.deepEqual(read.values['teams.enabled'], { set: true, value: true })
    const off = ok(
      setAuthPluginOption(probe, 'organization', 'teams.enabled', false)
    )
    assert.equal(
      (
        readAuthOptions(off.source, { plugin: 'organization' }, [
          'teams.enabled',
        ]) as any
      ).values['teams.enabled'].value,
      false
    )
    parses(off.source)
    const back = ok(
      setAuthPluginOption(off.source, 'organization', 'teams.enabled', true)
    )
    assert.equal(back.source, probe)
    assert.equal(
      (
        setAuthPluginOption(
          probe,
          'organization',
          'teams.enabled',
          'yes'
        ) as any
      ).reason,
      'invalid-value'
    )
  })

  test('a fresh organization recipe writes teams: { enabled: true }', () => {
    const on = ok(
      setAuthPlugin(starter, AUTH_PLUGIN_RECIPES['organization'], true)
    )
    const read: any = readAuthOptions(on.source, { plugin: 'organization' }, [
      'teams.enabled',
    ])
    assert.equal(read.values['teams.enabled'].value, true)
  })
})

describe('template imports and number limits', () => {
  test('setting the template option back to its default lets go of the import', () => {
    const on = ok(
      setAuthOptions(probe, { plugin: 'organization' }, { membershipLimit: 30 })
    )
    assert.match(on.source, /organizationMemberLimit/)
    const off = ok(
      setAuthOptions(
        on.source,
        { plugin: 'organization' },
        { membershipLimit: undefined }
      )
    )
    assert.ok(!off.source.includes('organizationMemberLimit'))
    parses(off.source)
  })

  test('a number too big to be written as a plain literal is refused', () => {
    const r: any = setAuthOptions(probe, {}, { 'rateLimit.max': 1e21 })
    assert.equal(r.reason, 'invalid-value')
  })

  test('a name already imported as a type is not declared twice', () => {
    const typeOnly = `import type { organizationMemberLimit } from '@pikku/better-auth'
export const a = pikkuBetterAuth(async () => betterAuth({
  plugins: [
    organization({ teams: { enabled: true } }),
  ],
}))
`
    const r = ok(
      setAuthOptions(
        typeOnly,
        { plugin: 'organization' },
        { membershipLimit: 5 }
      )
    )
    assert.equal((r.source.match(/organizationMemberLimit/g) ?? []).length, 2) // the import and the call
    assert.ok(!/import type/.test(r.source))
    parses(r.source)
    const inline = `import { type organizationMemberLimit, pikkuBan } from '@pikku/better-auth'
export const a = pikkuBetterAuth(async () => betterAuth({
  plugins: [
    organization({}),
  ],
}))
`
    const r2 = ok(
      setAuthOptions(inline, { plugin: 'organization' }, { membershipLimit: 5 })
    )
    assert.ok(!/type organizationMemberLimit/.test(r2.source))
    assert.equal((r2.source.match(/organizationMemberLimit/g) ?? []).length, 2)
    parses(r2.source)
  })
})

describe('removing an import statement', () => {
  test('a type-only import is taken out alone, not the import after it on the same line', () => {
    const source = `import type { organizationMemberLimit } from '@pikku/better-auth'; import { other } from 'x'
export const a = pikkuBetterAuth(async () => betterAuth({
  plugins: [
    organization({ teams: { enabled: true } }),
  ],
}))
`
    const r = ok(
      setAuthOptions(source, { plugin: 'organization' }, { membershipLimit: 5 })
    )
    assert.ok(r.source.includes("import { other } from 'x'"))
    assert.ok(!/import type/.test(r.source))
    parses(r.source)
    const back = ok(
      setAuthOptions(
        r.source,
        { plugin: 'organization' },
        { membershipLimit: undefined }
      )
    )
    assert.ok(back.source.includes("import { other } from 'x'"))
    parses(back.source)
  })

  test('a bare side-effect import before the template import survives its removal', () => {
    const source = `import './setup'
import { organizationMemberLimit } from '@pikku/better-auth'
export const a = pikkuBetterAuth(async () => betterAuth({
  plugins: [
    organization({ membershipLimit: organizationMemberLimit({ default: 5 }) }),
  ],
}))
`
    const back = ok(
      setAuthOptions(
        source,
        { plugin: 'organization' },
        { membershipLimit: undefined }
      )
    )
    assert.ok(back.source.startsWith("import './setup'\n"), back.source)
    assert.ok(!back.source.includes('organizationMemberLimit'))
    parses(back.source)
  })

  test('a quote or semicolon in a comment inside an import does not hide it', () => {
    const source = `import {
  organizationMemberLimit, // organization's membership cap; see docs
  pikkuBan,
} from '@pikku/better-auth'
export const a = pikkuBetterAuth(async () => betterAuth({
  plugins: [
    organization({}),
    pikkuBan(),
  ],
}))
`
    const r = ok(
      setAuthOptions(source, { plugin: 'organization' }, { membershipLimit: 5 })
    )
    assert.equal((r.source.match(/import /g) ?? []).length, 1, r.source)
    parses(r.source)
  })

  test('an emoji in a comment does not shift where an import is edited', () => {
    const body = `import { organization } from '@pikku/better-auth'
export const a = pikkuBetterAuth(async () => betterAuth({
  plugins: [
    organization({}),
  ],
}))
`
    for (const lead of ['// plain\n', '// 😀\n']) {
      const r = ok(
        setAuthOptions(
          lead + body,
          { plugin: 'organization' },
          { membershipLimit: 5 }
        )
      )
      assert.ok(
        r.source.includes(
          "import { organization, organizationMemberLimit } from '@pikku/better-auth'"
        ),
        r.source
      )
      parses(r.source)
    }
  })

  test('a comment beside an imported name survives adding another', () => {
    const source = `import { organization /* plugin */ } from '@pikku/better-auth'
export const a = pikkuBetterAuth(async () => betterAuth({
  plugins: [
    organization({}),
  ],
}))
`
    const r = ok(
      setAuthOptions(source, { plugin: 'organization' }, { membershipLimit: 5 })
    )
    assert.ok(
      r.source.includes(
        'import { organization /* plugin */, organizationMemberLimit }'
      ),
      r.source
    )
    parses(r.source)
  })

  test('a line comment after a name, and a block comment holding //, both survive', () => {
    const multi = `import {
  organization, // the plugin
  pikkuBan,
} from '@pikku/better-auth'
export const a = pikkuBetterAuth(async () => betterAuth({
  plugins: [
    organization({}),
    pikkuBan(),
  ],
}))
`
    const r = ok(
      setAuthOptions(multi, { plugin: 'organization' }, { membershipLimit: 5 })
    )
    assert.ok(r.source.includes('  organization, // the plugin\n'), r.source)
    assert.ok(r.source.includes('  organizationMemberLimit,'), r.source)
    parses(r.source)
    const single = `import { organization /* see https://x.example */ } from '@pikku/better-auth'
export const a = pikkuBetterAuth(async () => betterAuth({
  plugins: [
    organization({}),
  ],
}))
`
    const r2 = ok(
      setAuthOptions(single, { plugin: 'organization' }, { membershipLimit: 5 })
    )
    assert.ok(
      r2.source.includes(
        'import { organization /* see https://x.example */, organizationMemberLimit }'
      ),
      r2.source
    )
    parses(r2.source)
  })
})
