import assert from 'node:assert/strict'
import { fetch } from '@pikku/core/http'
import { assertMiddlewareAndPermissions } from '../assert-combined.js'
import type { ExpectedEvent } from '../assert-combined.js'

export async function testSessionIdentity(): Promise<void> {
  const request = (userId: string) =>
    fetch(
      new Request('http://localhost/api/test', {
        headers: { 'x-test-user-id': userId },
      })
    )
  assert.equal((await request('')).status, 401)
  assert.equal((await request('test-user-123')).status, 200)
}

/**
 * Test HTTP endpoint middleware and permission execution
 */
export async function testHTTPWiring(
  url: string,
  expected: ExpectedEvent[],
  singletonServices: any
): Promise<boolean> {
  console.log(`\n\nTest: ${url}`)
  console.log('─────────────────────────')

  const passed = await assertMiddlewareAndPermissions(
    expected,
    async () => {
      await fetch(new Request(`http://localhost${url}`))
    },
    singletonServices.logger
  )

  if (passed) {
    console.log(`\n✓ HTTP test for ${url} completed successfully`)
  } else {
    console.log(`\n✗ HTTP test for ${url} failed`)
  }

  return passed
}
