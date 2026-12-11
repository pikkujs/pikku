import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  collectApprovalSchemas,
  serializeWorkflowApprovalSchemas,
} from '../../../../src/functions/wirings/workflow/serialize-workflow-approval-schemas.js'
import { serializeWorkflowRegistration } from '../../../../src/functions/wirings/workflow/serialize-workflow-registration.js'

const OUT = '/project/.pikku/workflow/workflow-approval-schemas.gen.ts'

const approval = (key: string, file: string, name: string) => ({
  type: 'approval',
  schemaKey: key,
  schemaImport: { file, name },
})

describe('collectApprovalSchemas', () => {
  test('finds approvals nested in branches and skips unlisted workflows', () => {
    const meta = {
      gate: {
        steps: [
          {
            type: 'branch',
            branches: [{ steps: [approval('a#A', 'a.ts', 'A')] }],
          },
          approval('b#B', 'src/b.ts', 'B'),
        ],
      },
      scenario: { steps: [approval('s#S', 's.ts', 'S')] },
    }
    const schemas = collectApprovalSchemas(meta, ['gate'])
    assert.deepEqual([...schemas.keys()].sort(), ['a#A', 'b#B'])
  })
})

describe('serializeWorkflowApprovalSchemas', () => {
  test('registers each schema under its key', () => {
    const output = serializeWorkflowApprovalSchemas(
      OUT,
      '/project',
      new Map([
        ['src/b#B', { file: 'src/b.ts', name: 'B' }],
        ['src/a#A', { file: 'src/a.ts', name: 'A' }],
      ]),
      {}
    )
    assert.equal(
      output,
      [
        `import { addWorkflowApprovalSchema } from '@pikku/core/workflow'`,
        `import { A as schema0 } from '../../src/a.js'`,
        `import { B as schema1 } from '../../src/b.js'`,
        ``,
        `addWorkflowApprovalSchema('src/a#A', schema0)`,
        `addWorkflowApprovalSchema('src/b#B', schema1)`,
      ].join('\n')
    )
  })

  test('an addon passes its package name through', () => {
    const output = serializeWorkflowApprovalSchemas(
      OUT,
      '/project',
      new Map([['src/a#A', { file: 'src/a.ts', name: 'A' }]]),
      {},
      '@acme/addon'
    )
    assert.match(
      output,
      /addWorkflowApprovalSchema\('src\/a#A', schema0, '@acme\/addon'\)/
    )
  })

  test('no schemas writes an empty module', () => {
    assert.equal(
      serializeWorkflowApprovalSchemas(OUT, '/project', new Map(), {}),
      'export {}'
    )
  })
})

describe('serializeWorkflowRegistration', () => {
  test('imports the approval schemas so they register with the workflows', () => {
    const output = serializeWorkflowRegistration(
      '/project/.pikku/workflow/pikku-workflow-wirings.gen.ts',
      './meta.gen.js',
      ['gate'],
      new Map(),
      new Map(),
      {},
      undefined,
      './workflow-approval-schemas.gen.js'
    )
    assert.match(output, /import '\.\/workflow-approval-schemas\.gen\.js'/)
  })
})
