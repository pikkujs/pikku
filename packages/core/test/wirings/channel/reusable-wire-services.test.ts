import { describe, test, beforeEach } from 'node:test'
import * as assert from 'node:assert'
import { reusableWireServices } from '../../../src/wirings/channel/channel-common.js'
import { pikkuState, resetPikkuState } from '../../../src/pikku-state.js'

beforeEach(() => resetPikkuState())

describe('reusableWireServices', () => {
  const connection = { builtFor: 'connection' }
  const meta = (id: string, audit?: boolean) => {
    pikkuState(null, 'function', 'meta')[id] = {
      pikkuFuncId: id,
      ...(audit ? { audit: { durability: 'best-effort' } } : {}),
    } as any
  }

  test('an audited function is given none, so the runner builds its own', () => {
    meta('audited', true)
    assert.equal(reusableWireServices('audited', null, connection), undefined)
  })

  test('any other function keeps the connection’s', () => {
    meta('plain')
    assert.equal(reusableWireServices('plain', null, connection), connection)
  })

  test('a function with no meta keeps the connection’s', () => {
    assert.equal(reusableWireServices('unknown', null, connection), connection)
  })
})
