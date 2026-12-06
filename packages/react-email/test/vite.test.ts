import assert from 'node:assert'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { emailStyles, emailsViteConfig } from '../src/vite.js'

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

describe('emailStyles keeps every declaration', () => {
  test('a colour with opacity as rgba(), which email clients read', async () => {
    const out = await transform(mail('className="bg-primary/50"'))
    assert.ok(out?.includes('"backgroundColor":"rgba(59,63,92,0.5)"'), out)
  })

  test('a longhand written before its shorthand, which would otherwise be overridden', async () => {
    const out = await transform(mail('className="mb-4 m-0"'))
    assert.ok(out?.includes('{"margin":"0","marginBottom":"16px"}'), out)
  })

  test('a value that holds a semicolon', async () => {
    const out = await transform(
      mail('className="bg-[url(data:image/png;base64,AA)]"')
    )
    assert.ok(
      out?.includes('{"backgroundImage":"url(data:image/png;base64,AA)"}'),
      out
    )
  })
})

describe('emailStyles refuses', () => {
  for (const style of ['style="color: red"', 'style']) {
    test(`\`${style}\` beside a className, naming file and line`, async () => {
      await assert.rejects(
        transform(mail(`className="font-bold" ${style}`)),
        /mail\.tsx:2 .*style must be/
      )
    })
  }

  for (const attributes of [
    'className="font-bold" {...urgent}',
    '{...urgent} className="font-bold"',
  ]) {
    test(`\`${attributes}\`, where one style would silently replace the other`, async () => {
      await assert.rejects(transform(mail(attributes)), /mail\.tsx:2 .*spread/)
    })
  }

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

describe('emailStyles refuses a direct import of react-email', () => {
  const refused = async (code: string, id = join(root, 'mail.tsx')) =>
    assert.rejects(transform(code, id), (error: Error) => {
      assert.match(error.message, /(mail\.tsx|helper\.ts):\d+ imports from "/)
      assert.match(
        error.message,
        /import email components and their types from "@pikku\/react-email"/
      )
      return true
    })

  test('a component import, naming file and line', async () => {
    await assert.rejects(
      transform(
        `import { Text } from 'react'\nimport { Button } from 'react-email'\nexport const A = () => <Button />`
      ),
      /mail\.tsx:2 imports from "react-email"/
    )
  })
  test('a type import, a re-export and a dynamic import', async () => {
    await refused(
      `import type { ButtonProps } from 'react-email'\nexport type A = ButtonProps`
    )
    await refused(`export { Button } from 'react-email'`)
    await refused(`export * from "react-email"`)
    await refused(`export const load = () => import('react-email')`)
  })
  test('an @react-email package, in a file without a className', async () => {
    await refused(
      `import { render } from '@react-email/render'\nexport const a = 1`,
      join(root, 'helper.ts')
    )
    await refused(
      `import { Button } from '@react-email/components'\nexport const a = 1`
    )
  })
  test('and still converts the classes of a file that imports from @pikku/react-email', async () => {
    const out = await transform(
      `import { Text } from '@pikku/react-email'\nexport const A = () => <Text className="bg-primary">x</Text>`
    )
    assert.ok(out?.includes('#3b3f5c'), out)
    assert.ok(!out?.includes('className'), out)
  })
  test('but not a file outside the project or in node_modules', async () => {
    assert.equal(
      await transform(
        `import { Button } from 'react-email'`,
        join(tmpdir(), 'other', 'x.ts')
      ),
      undefined
    )
    assert.equal(
      await transform(
        `import { Button } from 'react-email'`,
        join(root, 'node_modules', 'p', 'x.ts')
      ),
      undefined
    )
  })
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

describe('emailsViteConfig', () => {
  test('is the style plugin and a one-file build that imports only react', () => {
    const config = emailsViteConfig({ theme: 'theme.css' }) as any
    assert.equal(config.plugins[0].name, 'pikku:email-styles')
    assert.equal(config.build.emptyOutDir, false)
    assert.deepEqual(config.build.lib, {
      entry: 'src/index.ts',
      formats: ['es'],
    })
    const { external } = config.build.rollupOptions
    for (const id of [
      'react',
      'react-dom/server',
      'react/jsx-runtime',
      'node:fs',
    ]) {
      assert.equal(external(id), true, id)
    }
    for (const id of [
      'react-email',
      '@pikku/react-email',
      './welcome.js',
      'html-to-text',
    ]) {
      assert.equal(external(id), false, id)
    }
  })

  test('merges what a project adds and keeps what it did not name', () => {
    const config = emailsViteConfig({
      theme: 'theme.css',
      config: {
        plugins: ['mine'],
        build: { minify: true, sourcemap: true },
        resolve: { alias: { a: 'b' } },
      },
    }) as any
    assert.equal(config.plugins.length, 2)
    assert.equal(config.plugins[1], 'mine')
    assert.equal(config.build.minify, true)
    assert.equal(config.build.sourcemap, true)
    assert.equal(config.build.target, 'es2022')
    assert.deepEqual(config.resolve, { alias: { a: 'b' } })
  })
})
