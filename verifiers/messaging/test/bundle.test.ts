import { test, expect } from 'bun:test'

test('bootstrap and service factory exclude unselected provider modules', async () => {
  const build = await Bun.build({
    entrypoints: [
      '.pikku/pikku-bootstrap.gen.ts',
      '.pikku/pikku-services.gen.ts',
    ],
    target: 'node',
  })
  const code = (
    await Promise.all(build.outputs.map((file) => file.text()))
  ).join('\n')
  expect(code).toContain('src/outbound.ts')
  expect(code).toContain('src/relationships.ts')
  expect(code).not.toContain('src/unused.ts')
  expect(code).not.toContain('UNUSED_PROVIDER_SENTINEL')
})
