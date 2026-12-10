import { afterEach, describe, test } from 'node:test'
import assert from 'node:assert'
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { websiteReference } from '../../src/intake/website-reference.js'

const made: string[] = []
afterEach(() => {
  while (made.length) rmSync(made.pop()!, { recursive: true, force: true })
})

const folder = () => {
  const dir = mkdtempSync(join(tmpdir(), 'website-reference-'))
  made.push(dir)
  return dir
}

/** A `pikku` that records its arguments, then does what `body` says (a shell script). */
const fakePikku = (dir: string, body: string) => {
  const file = join(dir, 'pikku')
  writeFileSync(file, `#!/bin/sh\necho "$@" > "${dir}/args.txt"\n${body}\n`)
  chmodSync(file, 0o755)
  return file
}

const MANIFEST = (id: string) =>
  JSON.stringify({
    version: 1,
    id,
    kind: 'website',
    input: { url: 'https://example.com/' },
    source: { at: '2026-12-10T00:00:00.000Z' },
    parts: ['page:/'],
  })

const wire = (out: string, id: string, signal = new AbortController().signal) =>
  ({ reference: { id, out, signal } }) as never

describe('websiteReference.gather', () => {
  test('gather runs the capture and returns its manifest', async () => {
    const dir = folder()
    const out = join(dir, 'example.com')
    const bin = fakePikku(
      dir,
      `mkdir -p "${out}" && echo '${MANIFEST('example.com')}' > "${out}/reference.json"`
    )
    const gather = websiteReference.gather as Function
    const manifest = await gather(
      { pikkuBinary: bin },
      { url: 'https://example.com/', pages: ['/', '/about'] },
      wire(out, 'example.com')
    )
    assert.strictEqual(manifest.kind, 'website')
    assert.deepStrictEqual(manifest.parts, ['page:/'])
    const args = (await import('node:fs')).readFileSync(
      join(dir, 'args.txt'),
      'utf8'
    )
    assert.strictEqual(
      args.trim(),
      `ui pages capture https://example.com/ --out ${out} --page /,/about`
    )
  })

  test('a capture that exits 1 is infra, not a manifest', async () => {
    const dir = folder()
    const bin = fakePikku(dir, 'echo "browser missing" >&2; exit 1')
    const gather = websiteReference.gather as Function
    await assert.rejects(
      gather(
        { pikkuBinary: bin },
        { url: 'https://example.com/' },
        wire(join(dir, 'example.com'), 'example.com')
      ),
      (error: any) =>
        error.name === 'HarnessInfraError' &&
        error.kind === 'exit-code' &&
        /browser missing/.test(error.output)
    )
  })

  test('a capture that leaves no reference.json is infra', async () => {
    const dir = folder()
    const bin = fakePikku(dir, 'exit 0')
    const gather = websiteReference.gather as Function
    await assert.rejects(
      gather(
        { pikkuBinary: bin },
        { url: 'https://example.com/' },
        wire(join(dir, 'example.com'), 'example.com')
      )
    )
  })

  test('abort stops the capture', async () => {
    const dir = folder()
    const out = join(dir, 'example.com')
    const bin = fakePikku(dir, `touch "${dir}/started"; sleep 30`)
    const controller = new AbortController()
    const gather = websiteReference.gather as Function
    const started = Date.now()
    const running = gather(
      { pikkuBinary: bin },
      { url: 'https://example.com/' },
      wire(out, 'example.com', controller.signal)
    )
    while (!existsSync(join(dir, 'started')))
      await new Promise((r) => setTimeout(r, 20))
    controller.abort()
    await assert.rejects(running, (error: any) => error.kind === 'aborted')
    assert.ok(Date.now() - started < 10_000)
  })

  test('the website reference carries the gates that check the capture and the plan', () => {
    assert.deepStrictEqual(
      websiteReference.intake?.gates.map((gate) => gate.name),
      ['capture-data', 'plan-evidence', 'plan-shape', 'plan-review']
    )
    assert.strictEqual(websiteReference.name, 'website')
  })
})
