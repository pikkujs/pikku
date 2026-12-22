import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { readSlides, setInspectorBinary } from '@pikku/inspector/native'

test('inspect a claimed deck separately from the project it lives in', async () => {
  const { binaryPath } =
    process.env.PIKKU_INSPECTOR === 'rs'
      ? await import('@pikku/inspector-rs')
      : await import('@pikku/inspector-go')
  setInspectorBinary(binaryPath())
  const path = 'artifacts/slides/harbour/deck.ts'
  const source = await readFile(new URL(path, import.meta.url), 'utf8')
  const deck = readSlides(path, source)
  assert.equal(deck.title, 'Harbour review')
  assert.deepEqual(
    deck.slides.map((s) => [s.id, s.source, s.line]),
    [
      ['overview', './overview.js', 9],
      ['forecast', './forecast.js', 10],
    ]
  )
  assert.equal(deck.slides[1]?.hidden, true)
  assert.throws(
    () => readSlides(path, source.replace("'forecast'", 'computed()')),
    /harbour\/deck.ts:10/
  )
})
