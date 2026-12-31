import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import ts from 'typescript'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { serializeTriggerTypes } from '../../../../src/functions/wirings/triggers/serialize-trigger-types.js'

/**
 * A trigger an addon ships runs with the addon's own services, which the app
 * that wires it does not have. The app's `wireTriggerSource` is generated, so
 * the generated file is compiled here, against core's real types.
 */
const CORE = resolve(import.meta.dirname, '../../../../../core/src')

const SERVICES = `
import type { CoreSingletonServices } from '@pikku/core/types'
export interface AppServices extends CoreSingletonServices { redis: { url: string } }
export interface AddonServices extends CoreSingletonServices { radio: { listen(): () => void } }
`
const ADDON = `
import type { CorePikkuTriggerFunctionConfig } from '@pikku/core/trigger'
import type { AddonServices } from './services.js'
export declare const deviceEvent: CorePikkuTriggerFunctionConfig<
  { address: string }, { value: number }, AddonServices
>
`

const typeErrors = (consumer: string): string[] => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'pikku-addon-trigger-')))
  try {
    const file = join(dir, 'fixture.ts')
    writeFileSync(join(dir, 'services.ts'), SERVICES)
    writeFileSync(join(dir, 'addon.ts'), ADDON)
    writeFileSync(
      join(dir, 'trigger.ts'),
      serializeTriggerTypes(
        "import type { AppServices } from './services.js'",
        'AppServices'
      )
    )
    writeFileSync(file, consumer)
    const program = ts.createProgram([file], {
      strict: true,
      noEmit: true,
      skipLibCheck: true,
      types: ['node'],
      typeRoots: [resolve(CORE, '../../../node_modules/@types')],
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ESNext,
      paths: {
        '@pikku/core/trigger': [join(CORE, 'wirings/trigger/index.ts')],
        '@pikku/core/http': [join(CORE, 'wirings/http/index.ts')],
        '@pikku/core/node': [join(CORE, 'wirings/node/index.ts')],
        '@pikku/core/types': [join(CORE, 'types/index.ts')],
        '@standard-schema/spec': [
          resolve(
            CORE,
            '../../../node_modules/.bun/node_modules/@standard-schema/spec'
          ),
        ],
      },
    })
    return ts
      .getPreEmitDiagnostics(program)
      .filter((d) => d.file?.fileName.startsWith(dir))
      .map((d) => ts.flattenDiagnosticMessageText(d.messageText, ' '))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

describe('wireTriggerSource takes a trigger an addon ships', () => {
  test('its services need not be the ones of the app', () => {
    assert.deepEqual(
      typeErrors(`
import { wireTriggerSource } from './trigger.js'
import { deviceEvent } from './addon.js'
wireTriggerSource({ name: 'x', func: deviceEvent, input: { address: 'A' } })
`),
      []
    )
  })

  test('its input is still checked', () => {
    const errors = typeErrors(`
import { wireTriggerSource } from './trigger.js'
import { deviceEvent } from './addon.js'
wireTriggerSource({ name: 'x', func: deviceEvent, input: { address: 1 } })
`)
    assert.equal(errors.length, 1)
    assert.match(errors[0]!, /number.*string/)
  })

  test('a function written in place has the services of the app, and only those', () => {
    const errors = typeErrors(`
import { wireTriggerSource } from './trigger.js'
wireTriggerSource({
  name: 'x',
  func: {
    func: async ({ redis, radio }) => {
      const url: string = redis.url
      return () => void [url, radio]
    },
  },
})
`)
    assert.equal(errors.length, 1)
    assert.match(errors[0]!, /radio/)
  })
})
