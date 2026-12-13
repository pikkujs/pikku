/**
 * Translated meta: English stays in code, other languages are per-key
 * overrides in `i18n/<locale>.json`, checked and compiled by `pikku all` and
 * overlaid by the meta service only when a caller asks for a locale.
 *
 * `addon/` is an add-on with its own `i18n/de.json`; `app/` wires it as
 * `greeter`, translates its own text in `i18n/de.json` and `i18n/de-AT.json`,
 * and overrides one add-on title under `addon.greeter`.
 *
 *   1. both i18n/ moved away    → pikku all writes no override file, and
 *                                 the meta service with no locale returns the
 *                                 generated files as they are
 *   2. i18n/ back               → every file of (1) is byte-identical; the only
 *                                 new files are the compiled i18n/<locale>.json
 *   3. { locale: 'de' }         → overlaid; an untranslated property stays
 *                                 English (per key, not per file)
 *   4. { locale: 'de-AT' }      → de-AT where it has the key, de where not
 *   5. add-on text              → the add-on's own German, under the app's
 *                                 override of it, in getMetaOverrides and in
 *                                 the add-on secret the app's meta carries
 *   6. an override of nothing   → PKU379, naming the nearest real path
 *   7. placeholders differ      → PKU380
 *   8. an add-on override of
 *      nothing                  → PKU379
 *   9. i18n/en.json             → PKU382: the code is already English
 *  10. a stale lock entry       → PKU381, a warning: the build passes
 *
 * A missing translation is never a failure: both catalogs translate only some
 * of the text, and every build above that is not expected to fail passes.
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deepStrictEqual } from 'node:assert'
import { LocalMetaService } from '@pikku/core/services/local-meta'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '../..')
const PIKKU = join(repoRoot, 'packages/cli/dist/bin/pikku.js')
const addonDir = join(here, 'addon')
const appDir = join(here, 'app')
const appCatalog = join(appDir, 'i18n/de.json')

class CheckFailed extends Error {}

const fail = (message: string, output?: string): never => {
  if (output) console.error(output)
  console.error(`✗ ${message}`)
  throw new CheckFailed(message)
}

const check = (condition: unknown, message: string, output?: string) => {
  if (!condition) fail(message, output)
}

const equal = (actual: unknown, expected: unknown, message: string) => {
  try {
    deepStrictEqual(actual, expected)
  } catch {
    fail(
      `${message}\n  expected ${JSON.stringify(expected)}\n  got      ${JSON.stringify(actual)}`
    )
  }
}

const pikkuAll = (cwd: string) => {
  const result = spawnSync('node', [PIKKU, 'all'], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, FORCE_COLOR: '0' },
  })
  return { status: result.status, output: `${result.stdout}${result.stderr}` }
}

const build = (cwd: string) => {
  const result = pikkuAll(cwd)
  if (result.status !== 0)
    fail(`pikku all failed in ${relative(here, cwd)}`, result.output)
  return result.output
}

const buildBoth = () => {
  build(addonDir)
  return build(appDir)
}

const snapshot = (root: string): Map<string, string> => {
  const files = new Map<string, string>()
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) walk(path)
      else
        files.set(
          relative(root, path),
          createHash('sha256').update(readFileSync(path)).digest('hex')
        )
    }
  }
  if (existsSync(root)) walk(root)
  return files
}

const withFile = (
  path: string,
  edit: (text: string) => string,
  run: () => void
) => {
  const original = existsSync(path) ? readFileSync(path, 'utf8') : undefined
  const edited = edit(original ?? '')
  if (edited === original) fail(`the edit to ${path} changed nothing`)
  writeFileSync(path, edited)
  try {
    run()
  } finally {
    if (original === undefined) rmSync(path, { force: true })
    else writeFileSync(path, original)
  }
}

const expectFailure = (cwd: string, code: string, ...mentions: string[]) => {
  const result = pikkuAll(cwd)
  if (result.status === 0)
    fail(
      `pikku all passed in ${relative(here, cwd)}, expected ${code}`,
      result.output
    )
  for (const text of [code, ...mentions]) {
    check(
      result.output.includes(text),
      `expected "${text}" in the output`,
      result.output
    )
  }
}

const catalogs = [join(addonDir, 'i18n'), join(appDir, 'i18n')]
const pikkuDirs = [join(addonDir, '.pikku'), join(appDir, '.pikku')]

try {
  // 1. no i18n/ anywhere
  for (const dir of catalogs) renameSync(dir, `${dir}.off`)
  try {
    buildBoth()
  } finally {
    for (const dir of catalogs) renameSync(`${dir}.off`, dir)
  }
  const before = pikkuDirs.map(snapshot)
  for (const files of before) {
    const compiled = [...files.keys()].filter((f) => /(^|\/)i18n\//.test(f))
    equal(
      compiled,
      [],
      'with no i18n/ anywhere, pikku all wrote override files'
    )
  }
  const plainFunctions = JSON.parse(
    readFileSync(
      join(appDir, '.pikku/function/pikku-functions-meta-verbose.gen.json'),
      'utf8'
    )
  )
  const untranslated = await new LocalMetaService(
    join(appDir, '.pikku')
  ).getFunctionsMeta()
  equal(
    untranslated,
    plainFunctions,
    'with no i18n/, getFunctionsMeta() is not the generated file'
  )
  console.log(
    '✓ with no i18n/ anywhere, no override file is written and the meta reads as generated'
  )

  // 2. i18n/ back: nothing else moves
  buildBoth()
  const after = pikkuDirs.map(snapshot)
  before.forEach((files, i) => {
    for (const [file, hash] of files) {
      check(
        after[i]!.get(file) === hash,
        `${relative(here, pikkuDirs[i]!)}/${file} changed when i18n/ was added`
      )
    }
    const added = [...after[i]!.keys()].filter((f) => !files.has(f))
    for (const file of added) {
      check(
        /(^|\/)i18n\/[^/]+\.json$/.test(file),
        `adding i18n/ also wrote ${file}`
      )
    }
  })
  check(
    existsSync(join(appDir, '.pikku/i18n/de.json')),
    'the app wrote no .pikku/i18n/de.json'
  )
  check(
    existsSync(join(addonDir, '.pikku/addon/i18n/de.json')),
    'the add-on wrote no .pikku/addon/i18n/de.json'
  )
  console.log(
    '✓ adding i18n/ changes no generated file; it only adds the compiled override files'
  )

  const meta = new LocalMetaService(join(appDir, '.pikku'))
  equal(
    await meta.getFunctionsMeta(),
    plainFunctions,
    'getFunctionsMeta() with no locale is not English'
  )
  equal(
    await meta.getFunctionsMeta({}),
    plainFunctions,
    'getFunctionsMeta({}) is not English'
  )
  console.log('✓ no locale: the getters return the English meta, unchanged')

  // 3. de, per key
  const de = await meta.getFunctionsMeta({ locale: 'de' })
  equal(
    [
      de.getUser!.title,
      de.getUser!.description,
      de.listUsers!.title,
      de.listUsers!.description,
    ],
    [
      'Benutzer abrufen',
      'Liest den Benutzer {userId}',
      'Benutzer auflisten',
      'Lists every user',
    ],
    'de did not overlay per key'
  )
  const scopes = await meta.getScopesMeta({ locale: 'de' })
  equal(
    [
      scopes.billing!.displayName,
      scopes.billing!.description,
      scopes.billing!.scopes!.read!.description,
    ],
    ['Abrechnung', 'Everything about money', 'Rechnungen lesen'],
    'de did not overlay the scope tree'
  )
  const flags = await meta.getFeatureFlagsMeta({ locale: 'de' })
  equal(
    flags.beta!.description,
    'Der Beta-Arbeitsbereich',
    'de did not overlay the flag'
  )
  const workflows = await meta.getWorkflowMeta({ locale: 'de' })
  const project = workflows.projectStart as any
  equal(
    [
      project.title,
      project.nodes['Make the project'].displayName,
      project.nodes['Make the project'].stepName,
      project.nodes['Set up its workspace'].displayName,
    ],
    ['Projektstart', 'Projekt anlegen', 'Make the project', undefined],
    'de did not put the step name on displayName, leaving stepName as the identity'
  )
  equal(
    (await meta.getFunctionsMeta()).getUser!.title,
    'Get user',
    'asking for de changed what an English caller reads'
  )
  console.log(
    '✓ de: translated keys overlay, untranslated ones stay English, English callers unaffected'
  )

  // 4. de-AT -> de -> en
  const deAT = await meta.getFunctionsMeta({ locale: 'de-AT' })
  equal(
    [
      deAT.getUser!.title,
      deAT.getUser!.description,
      deAT.listUsers!.description,
    ],
    ['Benutzer holen', 'Liest den Benutzer {userId}', 'Lists every user'],
    'de-AT did not fall back to de, then English'
  )
  equal(
    (await meta.getFunctionsMeta({ locale: 'fr' })).getUser!.title,
    'Get user',
    'a locale with no catalog is not English'
  )
  console.log(
    '✓ de-AT falls back to de, then English; a locale with no catalog is English'
  )

  // 5. add-on text
  const overrides = await meta.getMetaOverrides('de')
  equal(
    overrides.addon?.greeter?.function,
    {
      wave: { title: 'Hallo sagen', description: 'Winkt allen zu' },
      greet: { title: 'Jemanden grüßen', description: 'Sagt Hallo zu {name}' },
    },
    "the add-on's text is not its own German under the app's override"
  )
  const secrets = await meta.getSecretsMeta({ locale: 'de' })
  equal(
    [
      secrets.GREETER_TOKEN!.displayName,
      secrets.SLACK_CREDENTIALS!.displayName,
      secrets.SLACK_CREDENTIALS!.description,
    ],
    ['Greeter-Token', 'Slack', 'Das Bot-Token'],
    "the add-on's secret in the app's meta is not in the add-on's German"
  )
  console.log(
    "✓ add-on text: the app's override wins, the add-on's own German fills in, English last"
  )

  // 6-9. the build rule
  const editCatalog = (edit: (tree: any) => void) => (text: string) => {
    const tree = JSON.parse(text)
    edit(tree)
    return JSON.stringify(tree, null, 2)
  }

  withFile(
    appCatalog,
    editCatalog((tree) => {
      tree.function.getUsr = tree.function.getUser
      delete tree.function.getUser
    }),
    () =>
      expectFailure(appDir, 'PKU379', "'function.getUsr'", "'function.getUser'")
  )
  withFile(
    appCatalog,
    editCatalog((tree) => {
      tree.function.getUser.titel = 'Benutzer'
    }),
    () =>
      expectFailure(
        appDir,
        'PKU379',
        "'function.getUser.titel'",
        "'function.getUser.title'"
      )
  )
  console.log(
    '✓ an override of no entry or property fails with PKU379, naming the nearest real path'
  )

  withFile(
    appCatalog,
    editCatalog((tree) => {
      tree.function.getUser.description = 'Liest den Benutzer {id}'
    }),
    () => expectFailure(appDir, 'PKU380', '{id}', '{userId}')
  )
  console.log(
    '✓ a translation whose placeholders differ from the English fails with PKU380'
  )

  withFile(
    appCatalog,
    editCatalog((tree) => {
      tree.addon.greeter.function.wav = { title: 'Winken' }
    }),
    () =>
      expectFailure(
        appDir,
        'PKU379',
        "'addon.greeter.function.wav'",
        "'addon.greeter.function.wave'"
      )
  )
  console.log(
    "✓ an app's override of add-on text is checked against the add-on's published meta"
  )

  withFile(
    join(appDir, 'i18n/en.json'),
    () => JSON.stringify({ function: { getUser: { title: 'Fetch user' } } }),
    () => expectFailure(appDir, 'PKU382', 'metaLocale')
  )
  console.log(
    '✓ a catalog for the language the code is written in fails with PKU382'
  )

  withFile(
    join(appDir, 'i18n/de.lock.json'),
    () =>
      JSON.stringify({
        'function.getUser.title': { en: '000000000000', by: 'human' },
      }),
    () => {
      const output = build(appDir)
      check(
        output.includes('PKU381') &&
          output.includes("'function.getUser.title'"),
        'a stale translation was not reported with PKU381',
        output
      )
    }
  )
  console.log(
    '✓ a translation made from older English warns with PKU381 and the build passes'
  )
} catch (error) {
  if (!(error instanceof CheckFailed)) console.error(error)
  process.exit(1)
}
