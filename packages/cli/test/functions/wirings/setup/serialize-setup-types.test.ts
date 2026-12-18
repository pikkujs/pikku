import { strict as assert } from 'assert'
import { describe, test } from 'node:test'
import { serializeSetupTypes } from '../../../../src/functions/wirings/setup/serialize-setup-types.js'

const emit = (
  configTypeName?: string,
  allowShadowedServices?: string[],
  options?: Parameters<typeof serializeSetupTypes>[5]
) =>
  serializeSetupTypes(
    '../function/pikku-function-types.gen.js',
    configTypeName
      ? `import type { ${configTypeName} } from '../../src/application-types.js'`
      : '// Config type not found, will use fallback',
    configTypeName,
    "import type { RequiredSingletonServices, RequiredWireServices } from '../pikku-services.gen.js'",
    allowShadowedServices,
    options
  )

describe('serializeSetupTypes', () => {
  // These three are declared once, by bootstrap, and never touched again —
  // unlike everything on `#pikku/function`, which a feature imports daily.
  // Keeping them together is what lets the function leaf read as "how do I
  // write a function" rather than as a mix of the two.
  test('carries the factories an application declares exactly once', () => {
    const content = emit('Config')

    for (const name of ['pikkuConfig', 'pikkuServices', 'pikkuWireServices']) {
      assert.match(content, new RegExp(`export const ${name}\\b`))
    }
  })

  // `Config` moved here with `pikkuConfig`: the factory's return type is the
  // one place it is needed, so importing it from the function leaf meant that
  // leaf carried a type nothing on it referenced.
  test('re-exports the project Config alongside pikkuConfig', () => {
    assert.match(emit('Config'), /export type \{ Config \}/)
  })

  test('falls back to an open Config when the project declares none', () => {
    assert.match(emit(), /export type Config = any/)
  })

  test('warns when the factory shadows a service the host passed in', () => {
    const content = emit('Config')

    assert.match(
      content,
      /const shadowed = Object\.keys\(createdServices\)\.filter\(/
    )
    assert.match(content, /logger\?\.warn\?\.\(/)
    assert.match(content, /discarding what the host passed in/)
  })

  test('exempts nothing when the project opts none in', () => {
    // Typed, not inferred: an empty literal infers Set<never>, and the
    // `.has(name)` below is then a compile error in every project that opts none
    // in — which is every project by default.
    assert.match(
      emit('Config'),
      /const allowedToShadow = new Set<string>\(\[\]\)/
    )
  })

  test('exempts the services pikku.config.json opts in', () => {
    const content = emit('Config', ['kysely', 'secrets'])

    assert.match(
      content,
      /const allowedToShadow = new Set<string>\(\["kysely","secrets"\]\)/
    )
    assert.match(content, /!allowedToShadow\.has\(name\) &&/)
  })

  test('points at the config key as the way to silence the warning', () => {
    assert.match(
      emit('Config'),
      /allowShadowedServices\\` in pikku\.config\.json/
    )
  })

  test('registers the wire services factory on pikku state', () => {
    assert.match(
      emit('Config'),
      /__pikkuState\(null, 'package', 'factories', \{ \.\.\.factories, createWireServices: func as any \}\)/
    )
  })

  // The hooks are the fourth thing bootstrap declares once, and `pikku dev` and
  // `pikku serve` are what run them — so a project imports the definer from the
  // same barrel as the other three, typed to its own services.
  test('carries the server lifecycle for an application', () => {
    const content = emit('Config')

    assert.match(content, /export const pikkuServerLifecycle\b/)
    assert.match(
      content,
      /import \{ CreateWireServices, ServerLifecycle \} from '@pikku\/core\/types'/
    )
    assert.match(content, /ServerLifecycle<RequiredSingletonServices>/)
  })

  // An addon does not own a server, so a lifecycle exported from one would be
  // documented, importable, and never run.
  test('an addon has no lifecycle to declare', () => {
    const content = emit('Config', undefined, { addon: true })

    assert.doesNotMatch(content, /pikkuServerLifecycle/)
    assert.doesNotMatch(content, /ServerLifecycle/)
  })

  // Every runtime hands the factory a logger, variables and secrets, so an app
  // takes them from existingServices rather than building its own (PKU726).
  test('fills in the core services the host did not pass', () => {
    const content = emit('Config')

    assert.match(
      content,
      /const existingServices = __withCoreServiceDefaults\(hostServices\)/
    )
    assert.match(
      content,
      /existingServices: Omit<Partial<SingletonServices>, keyof CoreServiceDefaults> & CoreServiceDefaults/
    )
    assert.doesNotMatch(content, /__DefaultSchemaService/)
  })

  test('builds the default schema service from the schema package it found', () => {
    const content = emit('Config', undefined, {
      schemaService: {
        name: 'CFWorkerSchemaService',
        from: '@pikku/schema-cfworker',
      },
    })

    assert.match(
      content,
      /import \{ CFWorkerSchemaService as __DefaultSchemaService \} from '@pikku\/schema-cfworker'/
    )
    assert.match(
      content,
      /__withCoreServiceDefaults\(hostServices, \(logger\) => new __DefaultSchemaService\(logger\)\)/
    )
    assert.match(
      content,
      /& CoreServiceDefaults & Required<Pick<CoreServiceDefaults, 'schema'>>\) =>/
    )
  })

  // A default the app replaces is not the host's, so it is not worth a warning.
  test('warns only about what the host itself passed', () => {
    assert.match(
      emit('Config'),
      /\(hostServices as any\)\[name\] !== undefined &&/
    )
  })

  // \`new TypedVariablesService(existingServices.variables)\` keeps the host's
  // service inside it, which is what PKU726 asks for, so it is no replacement.
  test('does not warn about a wrapper of the host service', () => {
    const content = emit('Config')
    assert.match(
      content,
      /!__wraps\(\(createdServices as any\)\[name\], \(hostServices as any\)\[name\]\)/
    )
    assert.match(content, /Object\.values\(created\)\.includes\(host\)/)
  })
  // A deploy platform's own variables, read by a global middleware that also
  // runs inside addon functions, are lent to every addon from one config key.
  test('registers addonVariableGrants on the app state', () => {
    const content = emit('Config', undefined, {
      addonVariableGrants: ['PLATFORM_STAGE_ID', 'PLATFORM_API_URL'],
    })

    assert.match(
      content,
      /__pikkuState\(null, 'package', 'addonVariableGrants', \["PLATFORM_STAGE_ID","PLATFORM_API_URL"\]\)/
    )
  })

  test('registers no addonVariableGrants when the project sets none', () => {
    assert.doesNotMatch(emit('Config'), /addonVariableGrants/)
    assert.doesNotMatch(
      emit('Config', undefined, { addonVariableGrants: [] }),
      /addonVariableGrants/
    )
  })

  // The grant belongs to the app; an addon's own setup file must not set it.
  test('an addon registers no addonVariableGrants', () => {
    assert.doesNotMatch(
      emit('Config', undefined, {
        addon: true,
        addonVariableGrants: ['PLATFORM_STAGE_ID'],
      }),
      /addonVariableGrants/
    )
  })
})
