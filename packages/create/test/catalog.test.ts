import { strict as assert } from 'assert'
import { describe, test } from 'node:test'
import fs from 'fs'
import path from 'path'

import {
  DEFAULT_TEMPLATE,
  defaultTemplate,
  RECIPES,
  resolveChoice,
  TEMPLATES,
  UnknownChoiceError,
} from '../src/catalog.js'
import { STARTER_TEMPLATE_REF, STARTER_TEMPLATE_SOURCE } from '../src/utils.js'

const repoRoot = path.join(import.meta.dirname, '..', '..', '..')

describe('templates and recipes', () => {
  test('the default is the starter, downloaded from its own repository', () => {
    const starter = defaultTemplate()
    assert.equal(DEFAULT_TEMPLATE, 'starter')
    assert.equal(starter.kind, 'template')
    assert.equal(starter.source, STARTER_TEMPLATE_SOURCE)
    assert.equal(starter.ref, STARTER_TEMPLATE_REF)
  })

  test('no name is both a template and a recipe', () => {
    const templateNames = TEMPLATES.flatMap((t) => [
      t.name,
      ...(t.aliases ?? []),
    ])
    assert.deepEqual(
      RECIPES.filter((r) => templateNames.includes(r.name)).map((r) => r.name),
      []
    )
  })

  test('every recipe except the ones kept elsewhere is a directory in recipes/', () => {
    const missing = RECIPES.map((r) => r.name).filter(
      (name) =>
        !fs.existsSync(path.join(repoRoot, 'recipes', name, 'package.json'))
    )
    // messaging-whatsapp has no recipe directory yet; it is listed for the picker.
    assert.deepEqual(missing, ['messaging-whatsapp'])
  })

  test('the online shop is a stripped Bun template from its own repository', () => {
    const shop = TEMPLATES.find((t) => t.name === 'online-shop')!
    assert.equal(shop.source, 'gh:pikkujs/template-online-shop')
    assert.equal(shop.strip, true)
    assert.equal(shop.bun, true)
  })
})

describe('resolveChoice', () => {
  test('returns nothing when neither flag is given', () => {
    assert.equal(resolveChoice({}), undefined)
  })

  test('--template names a template', () => {
    assert.equal(
      resolveChoice({ template: 'online-shop' })?.name,
      'online-shop'
    )
  })

  for (const alias of ['starter-template', 'cloud']) {
    test(`--template ${alias} is still the starter`, () => {
      assert.equal(resolveChoice({ template: alias })?.name, 'starter')
    })
  }

  test('--template still accepts a recipe name', () => {
    const choice = resolveChoice({ template: 'express' })
    assert.equal(choice?.kind, 'recipe')
    assert.equal(choice?.name, 'express')
  })

  test('--recipe names a recipe', () => {
    assert.equal(resolveChoice({ recipe: 'bullmq' })?.kind, 'recipe')
  })

  test('--recipe refuses a template, saying which flag to use', () => {
    assert.throws(
      () => resolveChoice({ recipe: 'online-shop' }),
      (error: Error) =>
        error instanceof UnknownChoiceError &&
        error.message.includes('pass --template online-shop')
    )
  })

  test('refuses both flags at once', () => {
    assert.throws(
      () => resolveChoice({ template: 'starter', recipe: 'express' }),
      /either --template or --recipe/
    )
  })

  for (const flag of ['template', 'recipe'] as const) {
    test(`refuses an unknown --${flag}, listing what exists`, () => {
      assert.throws(
        () => resolveChoice({ [flag]: 'no-such-thing' }),
        (error: Error) =>
          error instanceof UnknownChoiceError &&
          error.message.includes('Templates: starter, online-shop') &&
          error.message.includes('Recipes: aws-lambda')
      )
    })
  }
})
