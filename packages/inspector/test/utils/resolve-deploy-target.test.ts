import { describe, test } from 'node:test'
import assert from 'node:assert'
import {
  IncompatibleDeployTargetError,
  incompatibleServicesFor,
  resolveDeployTarget,
} from '../../src/utils/resolve-deploy-target.js'

describe('resolveDeployTarget', () => {
  test('default → serverless', () => {
    assert.strictEqual(resolveDeployTarget({}, new Set()), 'serverless')
  })

  test('explicit deploy: server → server', () => {
    assert.strictEqual(
      resolveDeployTarget({ deploy: 'server' }, new Set()),
      'server'
    )
  })

  test('explicit deploy: serverless with no incompatible svc → serverless', () => {
    assert.strictEqual(
      resolveDeployTarget(
        { deploy: 'serverless', services: { services: ['kysely'] } as any },
        new Set(['fs'])
      ),
      'serverless'
    )
  })

  test('serverlessIncompatible service forces server even without deploy flag', () => {
    assert.strictEqual(
      resolveDeployTarget(
        { services: { services: ['metaService'] } as any },
        new Set(['metaService'])
      ),
      'server'
    )
  })

  test('serverlessIncompatible takes precedence over explicit deploy: server', () => {
    assert.strictEqual(
      resolveDeployTarget(
        {
          deploy: 'server',
          services: { services: ['metaService'] } as any,
        },
        new Set(['metaService'])
      ),
      'server'
    )
  })

  test('explicit deploy: serverless + incompatible svc → throws', () => {
    assert.throws(
      () =>
        resolveDeployTarget(
          {
            deploy: 'serverless',
            services: { services: ['metaService', 'unrelated'] } as any,
          },
          new Set(['metaService']),
          'myFunction'
        ),
      (err: unknown) => {
        assert.ok(err instanceof IncompatibleDeployTargetError)
        assert.strictEqual(err.functionName, 'myFunction')
        assert.deepStrictEqual(err.incompatibleServices, ['metaService'])
        assert.match(err.message, /serverless-incompatible/)
        assert.match(err.message, /myFunction/)
        return true
      }
    )
  })

  test('multiple incompatible services are all reported', () => {
    assert.throws(
      () =>
        resolveDeployTarget(
          {
            deploy: 'serverless',
            services: {
              services: ['metaService', 'localContent'],
            } as any,
          },
          new Set(['metaService', 'localContent']),
          'multiSvc'
        ),
      (err: unknown) => {
        assert.ok(err instanceof IncompatibleDeployTargetError)
        assert.deepStrictEqual(err.incompatibleServices, [
          'metaService',
          'localContent',
        ])
        return true
      }
    )
  })

  test('handles funcMeta with no services field', () => {
    assert.strictEqual(
      resolveDeployTarget({ deploy: 'server' }, new Set(['metaService'])),
      'server'
    )
  })

  test('defaultTarget: server overrides the serverless default', () => {
    assert.strictEqual(
      resolveDeployTarget({}, new Set(), '<unknown>', 'server'),
      'server'
    )
  })

  test('explicit deploy flag wins over defaultTarget', () => {
    assert.strictEqual(
      resolveDeployTarget({ deploy: 'serverless' }, new Set(), 'fn', 'server'),
      'serverless'
    )
    assert.strictEqual(
      resolveDeployTarget({ deploy: 'server' }, new Set(), 'fn', 'serverless'),
      'server'
    )
  })

  test('serverlessIncompatible still forces server regardless of defaultTarget', () => {
    assert.strictEqual(
      resolveDeployTarget(
        { services: { services: ['metaService'] } as any },
        new Set(['metaService']),
        'fn',
        'serverless'
      ),
      'server'
    )
  })
})

describe('incompatibleServicesFor', () => {
  test('names every incompatible service the function uses', () => {
    assert.deepEqual(
      incompatibleServicesFor(
        { services: { services: ['kysely', 'pdfService', 'ghostscript'] } },
        new Set(['pdfService', 'ghostscript'])
      ),
      ['pdfService', 'ghostscript']
    )
  })

  test('a function on compatible services names none', () => {
    assert.deepEqual(
      incompatibleServicesFor(
        { services: { services: ['kysely'] } },
        new Set(['pdfService'])
      ),
      []
    )
  })

  test('a function with no services names none', () => {
    assert.deepEqual(incompatibleServicesFor({}, new Set(['pdfService'])), [])
  })
})
