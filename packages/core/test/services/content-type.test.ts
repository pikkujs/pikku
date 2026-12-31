import assert from 'node:assert/strict'
import { test } from 'node:test'
import { guessContentType } from '../../src/services/content-type.js'

test('only a known extension in the final segment yields a content type', () => {
  assert.equal(guessContentType('media/picture.PNG'), 'image/png')
  for (const key of ['notes.txt/log', '.md', 'doc.foo', 'file.constructor']) {
    assert.equal(guessContentType(key), undefined)
  }
})
