import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readSlides } from '../../src/native/helpers.js'
import { availableEngines, withEngine } from './test-engines.js'

const source = `import { pikkuSlides } from '@pikku/slides'
import Cover from './cover.js'
export const deck = pikkuSlides({
  title: "船 🚢",
  slides: [
    { id: "cover", component: Cover, notes: 'Notes', hidden: false, transition: 'fade' }
  ]
})`
for (const engine of availableEngines()) {
  test(
    engine + ' reads a static deck without loading its components',
    async () =>
      withEngine(engine, async () => {
        const deck = readSlides('deck.ts', source)
        assert.equal(deck.title, '船 🚢')
        assert.deepEqual(deck.slides, [
          {
            id: 'cover',
            component: 'Cover',
            source: './cover.js',
            notes: 'Notes',
            hidden: false,
            transition: 'fade',
            line: 6,
          },
        ])
        for (const [from, to] of [
          ['"cover"', 'id()'],
          ['id:', '[computed]:'],
          ['Cover, notes', 'Missing, notes'],
          ["'Notes'", '...more'],
          ['hidden: false', '...more'],
          ['hidden: false', 'hidden: false, hidden: true'],
          ['component: Cover', 'component: make()'],
          ['slides: [', 'slides: [ ...slides,'],
          ['slides: [', 'slides: [{id:"cover",component:Cover},'],
          ['slides: [', 'slides: make(['],
          ['export const', 'const'],
          ['export const', 'export let'],
          ['pikkuSlides({', 'notSlides({'],
          ['@pikku/slides', 'other'],
          ["'./cover.js'", "'../cover.js'"],
          ['title:', 'unknown:'],
          ['slides: [', 'slides: create().map(callback),other:['],
        ] as const) {
          assert.throws(
            () => readSlides('deck.ts', source.replace(from, to)),
            /deck.ts:\d+/,
            to
          )
        }
      })
  )
}
