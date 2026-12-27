import { afterEach, describe, test } from 'node:test'
import assert from 'node:assert'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { execFile } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { websiteReference } from '../../../src/intakes/website/reference.js'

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
    source: { at: new Date().toISOString() },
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

  test('an address that is not http(s), and pages that are not paths, are refused before anything runs', async () => {
    const dir = folder()
    const bin = fakePikku(dir, 'exit 0')
    const gather = websiteReference.gather as Function
    for (const url of ['--help', 'file:///etc/passwd', '-h', 'ftp://x.test/'])
      await assert.rejects(
        gather({ pikkuBinary: bin }, { url }, wire(join(dir, 'x'), 'x')),
        (e: any) => e.kind === 'precondition',
        url
      )
    for (const pages of [['--out=/etc'], ['/a,/b']])
      await assert.rejects(
        gather(
          { pikkuBinary: bin },
          { url: 'https://example.com/', pages },
          wire(join(dir, 'x'), 'x')
        ),
        (e: any) => e.kind === 'precondition'
      )
    assert.ok(!existsSync(join(dir, 'args.txt')))
  })

  test('a reference.json left by an earlier capture is not the answer to this one', async () => {
    const dir = folder()
    const out = join(dir, 'example.com')
    mkdirSync(out, { recursive: true })
    writeFileSync(
      join(out, 'reference.json'),
      MANIFEST('example.com').replace(
        /"at":"[^"]*"/,
        '"at":"2020-01-01T00:00:00.000Z"'
      )
    )
    const bin = fakePikku(dir, 'exit 0')
    const gather = websiteReference.gather as Function
    await assert.rejects(
      gather(
        { pikkuBinary: bin },
        { url: 'https://example.com/' },
        wire(out, 'example.com')
      ),
      (e: any) => e.kind === 'unparseable'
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
    // the whole group is gone, not only the shell: nothing is left sleeping
    await new Promise((r) => setTimeout(r, 200))
    const left = await new Promise<string>((resolve) =>
      execFile('pgrep', ['-f', `${dir}/pikku`], (_e, out) => resolve(out))
    )
    assert.strictEqual(left.trim(), '')
  })

  test('the website reference carries the gates that check the capture and the plan', () => {
    assert.deepStrictEqual(
      websiteReference.intake?.gates.map((gate) => gate.name),
      ['capture-data', 'plan-evidence', 'plan-shape', 'plan-review']
    )
    assert.strictEqual(websiteReference.name, 'website')
  })
})
