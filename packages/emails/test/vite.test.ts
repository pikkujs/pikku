import assert from 'node:assert'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { emailStyles } from '../src/vite.js'

const root = mkdtempSync(join(tmpdir(), 'pikku-emails-'))
const theme = join(root, 'theme.css')
const themeWith = (primary: string) => `
:root { --primary: ${primary}; }
@custom-variant dark (&:is(.dark *));
.dark {
  --primary: #000000;
}
@theme inline { --color-primary: var(--primary); }
`
writeFileSync(theme, themeWith('#3b3f5c'))

const transform = async (
  code: string,
  id = join(root, 'mail.tsx'),
  themePath = theme
) => {
  const plugin = emailStyles({ theme: themePath })
  plugin.configResolved({ root })
  const result = await plugin.transform.call(
    {
      error: (message: string): never => {
        throw new Error(message)
      },
      addWatchFile: () => {},
    },
    code,
    id
  )
  return result?.code
}

const mail = (attributes: string) =>
  `export const Mail = ({ urgent }) => (\n  <a ${attributes}>Go</a>\n)\n`

describe('emailStyles converts', () => {
  test('a literal class string into a style with hex theme colours', async () => {
    const out = await transform(mail('className="bg-primary font-bold"'))
    assert.ok(out?.includes('"backgroundColor":"#3b3f5c"'), out)
    assert.ok(out?.includes('"fontWeight":"700"'), out)
    assert.ok(!out?.includes('className'), out)
  })

  test('both sides of a choice between literal strings', async () => {
    const out = await transform(
      mail("className={urgent ? 'font-bold' : 'bg-primary'}")
    )
    assert.match(
      out!,
      /style=\{urgent \? \{"fontWeight":"700"\} : \{"backgroundColor":"#3b3f5c"\}\}/
    )
  })

  test('an explicit style so that it wins, wherever it is written', async () => {
    const out = await transform(
      mail('style={{ color: "red" }} className="font-bold"')
    )
    assert.match(
      out!,
      /style=\{\{ \.\.\.\(\{"fontWeight":"700"\}\), \.\.\.\(\{ color: "red" \}\) \}\}/
    )
    assert.equal(out!.match(/style=/g)?.length, 1)
  })

  test('without moving any line, also after non-ASCII text', async () => {
    const code =
      'export const Mail = () => (\n  <p title="Über 🎉">Grüße <a className="font-bold">los</a></p>\n)\n'
    const out = await transform(code)
    assert.equal(out!.split('\n').length, code.split('\n').length)
    assert.ok(
      out!.includes('Grüße <a style={{"fontWeight":"700"}}>los</a></p>'),
      out
    )
  })

  test('with a theme path relative to the Vite root', async () => {
    const out = await transform(
      mail('className="bg-primary"'),
      undefined,
      'theme.css'
    )
    assert.ok(out?.includes('#3b3f5c'), out)
  })

  test('with the theme as it is now', async () => {
    writeFileSync(theme, themeWith('#aa0000'))
    const out = await transform(mail('className="bg-primary"'))
    writeFileSync(theme, themeWith('#3b3f5c'))
    assert.ok(out?.includes('#aa0000'), out)
  })
})

describe('emailStyles refuses', () => {
  test('an assembled class name, naming file and line', async () => {
    await assert.rejects(
      transform(mail('className={`bg-${urgent}`}')),
      /mail\.tsx:2 .*literal/
    )
  })

  test('a class helper such as cn(), which only runs when the email is sent', async () => {
    await assert.rejects(
      transform(mail("className={cn('font-bold', urgent && 'bg-primary')}")),
      /mail\.tsx:2 .*literal/
    )
  })

  test('a className handed through from a prop', async () => {
    await assert.rejects(
      transform(mail('className={urgent}')),
      /mail\.tsx:2 .*literal/
    )
  })

  test('a class that does not exist', async () => {
    await assert.rejects(
      transform(mail('className="font-bold bg-primry"')),
      /mail\.tsx:2 .*"bg-primry"/
    )
  })

  for (const name of ['hover:bg-primary', 'md:font-bold']) {
    test(`${name}, which cannot be an inline style`, async () => {
      await assert.rejects(
        transform(mail(`className="${name}"`)),
        new RegExp(`mail\\.tsx:2 "${name}" cannot be used in an email`)
      )
    })
  }
})

describe('emailStyles leaves alone', () => {
  test('files that are not tsx, outside the root, or without a class', async () => {
    assert.equal(
      await transform(mail('className="x"'), join(root, 'a.ts')),
      undefined
    )
    assert.equal(
      await transform(mail('className="x"'), '/elsewhere/a.tsx'),
      undefined
    )
    assert.equal(
      await transform(
        mail('className="x"'),
        join(root, 'node_modules/p/a.tsx')
      ),
      undefined
    )
    assert.equal(await transform(mail('href="/"')), undefined)
  })
})
