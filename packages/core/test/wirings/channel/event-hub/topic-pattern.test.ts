import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { matchesTopicPattern } from '../../../../src/wirings/channel/event-hub/topic-pattern.js'

describe('matchesTopicPattern', () => {
  test('a literal pattern matches only itself', () => {
    assert.equal(matchesTopicPattern('orders', 'orders'), true)
    assert.equal(matchesTopicPattern('orders', 'orders:1'), false)
  })

  test('${string} matches any text, including none', () => {
    assert.equal(matchesTopicPattern('order:${string}', 'order:42'), true)
    assert.equal(matchesTopicPattern('order:${string}', 'order:'), true)
    assert.equal(matchesTopicPattern('order:${string}', 'board:42'), false)
  })

  test('a pattern is anchored at both ends', () => {
    assert.equal(matchesTopicPattern('order:${string}', 'x-order:42'), false)
    assert.equal(
      matchesTopicPattern('org:${string}:orders', 'org:7:orders:extra'),
      false
    )
    assert.equal(
      matchesTopicPattern('org:${string}:orders', 'org:7:orders'),
      true
    )
  })

  test('${number} only matches a number', () => {
    assert.equal(matchesTopicPattern('job:${number}', 'job:12'), true)
    assert.equal(matchesTopicPattern('job:${number}', 'job:12.5'), true)
    assert.equal(matchesTopicPattern('job:${number}', 'job:abc'), false)
  })

  test('regex characters in a literal part are literal', () => {
    assert.equal(matchesTopicPattern('a.b', 'a.b'), true)
    assert.equal(matchesTopicPattern('a.b', 'axb'), false)
  })
})
