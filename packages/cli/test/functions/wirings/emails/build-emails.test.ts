import { strict as assert } from 'node:assert'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import {
  buildEmails,
  EMAILS_META_FILE,
} from '../../../../src/functions/wirings/emails/build-emails.js'

const roots: string[] = []
after(() =>
  roots.forEach((root) => rmSync(root, { recursive: true, force: true }))
)

const MODULE = `
export const locales = ['en', 'de']
export const samples = {
  welcome: { name: 'Ada', appUrl: 'https://example.invalid' },
  'reset-password': { resetUrl: 'https://example.invalid/r' },
}
export const renderEmail = ({ name, locale, data }) => {
  if (globalThis.__failEmail === name + ':' + locale) throw new Error('boom')
  return { subject: name + ' in ' + locale, html: '<p>' + JSON.stringify(data) + '</p>', text: name }
}
`

const project = ({
  withPackage = true,
  withBuildScript = true,
  moduleSource = MODULE,
}: {
  withPackage?: boolean
  withBuildScript?: boolean
  moduleSource?: string
} = {}) => {
  const root = mkdtempSync(join(tmpdir(), 'pikku-emails-step-'))
  roots.push(root)
  if (withPackage) {
    const dir = join(root, 'packages/emails')
    mkdirSync(join(dir, 'dist'), { recursive: true })
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({
        name: 'emails',
        type: 'module',
        exports: {
          '.': { types: './dist/index.d.ts', default: './dist/index.js' },
        },
        scripts: withBuildScript ? { build: 'echo build' } : {},
      })
    )
    writeFileSync(join(dir, 'src.js'), moduleSource)
  }
  // the project's own build script writes the built file: here, a copy
  const build = (dir: string) => {
    writeFileSync(
      join(dir, 'dist/index.js'),
      readFileSync(join(dir, 'src.js'), 'utf8')
    )
    return undefined
  }
  return { root, outDir: join(root, '.pikku'), build }
}

describe('the emails step of pikku all', () => {
  test('does nothing, and writes nothing, for a project without an emails package', async () => {
    const { root, outDir } = project({ withPackage: false })
    assert.equal(await buildEmails({ rootDir: root, outDir }), undefined)
    assert.throws(() => readFileSync(join(outDir, EMAILS_META_FILE)))
  })

  test('does nothing for a packages/emails that is an addon', async () => {
    const { root, outDir } = project()
    writeFileSync(
      join(root, 'packages/emails/pikku.config.json'),
      JSON.stringify({ addon: { displayName: 'Emails' } })
    )
    const build = () => assert.fail('an addon is not built')
    assert.equal(await buildEmails({ rootDir: root, outDir, build }), undefined)
  })

  test('does nothing for a package that has no build script', async () => {
    const { root, outDir, build } = project({ withBuildScript: false })
    assert.equal(await buildEmails({ rootDir: root, outDir, build }), undefined)
  })

  test('builds the package with its own build script and describes every email', async () => {
    const scripts: string[] = []
    const { root, outDir, build } = project()
    const meta = await buildEmails({
      rootDir: root,
      outDir,
      build: (dir, script) => {
        scripts.push(script)
        return build(dir)
      },
    })
    assert.deepEqual(scripts, ['build'])
    const written = JSON.parse(
      readFileSync(join(outDir, EMAILS_META_FILE), 'utf8')
    )
    assert.deepEqual(written, meta)
    assert.deepEqual(written, {
      package: 'packages/emails',
      templates: {
        'reset-password': {
          variables: ['resetUrl'],
          locales: {
            en: { subject: 'reset-password in en' },
            de: { subject: 'reset-password in de' },
          },
        },
        welcome: {
          variables: ['appUrl', 'name'],
          locales: {
            en: { subject: 'welcome in en' },
            de: { subject: 'welcome in de' },
          },
        },
      },
    })
  })

  test('reads the languages from the inlang project when the module does not name them', async () => {
    const { root, outDir, build } = project({
      moduleSource: MODULE.replace("export const locales = ['en', 'de']\n", ''),
    })
    const dir = join(root, 'packages/emails')
    mkdirSync(join(dir, 'project.inlang'))
    writeFileSync(
      join(dir, 'project.inlang/settings.json'),
      JSON.stringify({ locales: ['en', 'fr'] })
    )
    const meta = await buildEmails({ rootDir: root, outDir, build })
    assert.deepEqual(Object.keys(meta!.templates.welcome!.locales), [
      'en',
      'fr',
    ])
  })

  test('fails, naming the email and the language, when one does not render', async () => {
    const { root, outDir, build } = project()
    ;(globalThis as any).__failEmail = 'welcome:de'
    try {
      await assert.rejects(
        buildEmails({ rootDir: root, outDir, build }),
        /The email "welcome" does not render in "de" with its sample: boom/
      )
    } finally {
      delete (globalThis as any).__failEmail
    }
  })

  test('fails with the build output when the package does not build', async () => {
    const { root, outDir } = project()
    await assert.rejects(
      buildEmails({ rootDir: root, outDir, build: () => 'vite exploded' }),
      /did not build:\nvite exploded/
    )
  })

  test('fails when the package has no samples to render', async () => {
    const { root, outDir, build } = project({
      moduleSource: MODULE.replace(/export const samples[\s\S]*?\n}\n/, ''),
    })
    await assert.rejects(
      buildEmails({ rootDir: root, outDir, build }),
      /must export samples/
    )
  })
})
