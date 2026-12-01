import { test } from 'node:test'
import assert from 'node:assert/strict'
import { projectVirtualUserEnvironments } from '../../../../src/functions/wirings/workflow/serialize-virtual-users.js'

// What is written to virtual-user-environments.gen.json, which a deployed
// bundle carries: the production flag the rule reads, and nothing else.
test('an environment keeps only whether it is production', () => {
  assert.deepEqual(
    projectVirtualUserEnvironments({
      staging: { apiUrl: 'https://staging.example', production: false } as any,
      production: {
        apiUrl: 'https://example',
        paths: { app: '/' },
        production: true,
      } as any,
    }),
    { staging: {}, production: { production: true } }
  )
})

test('no environments project to none', () => {
  assert.deepEqual(projectVirtualUserEnvironments(), {})
})
