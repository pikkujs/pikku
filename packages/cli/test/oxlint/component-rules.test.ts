import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const PLUGIN = fileURLToPath(
  new URL('../../src/oxlint/pikku-plugin.ts', import.meta.url)
)

/** Lints `code` with `bun lint` and returns `rule:line` for each finding. */
const lint = async (code: string, blocks?: string[]): Promise<string[]> => {
  const dir = await mkdtemp(join(tmpdir(), 'pikku-components-'))
  try {
    await writeFile(
      join(dir, '.oxlintrc.json'),
      JSON.stringify({
        jsPlugins: [PLUGIN],
        categories: { correctness: 'off' },
        rules: {
          'pikku/no-raw-control': 'error',
          'pikku/no-idle-own-part': 'error',
          'pikku/no-own-look': blocks ? ['error', { blocks }] : 'error',
        },
      })
    )
    await writeFile(join(dir, 'a.tsx'), code)
    const out = await new Promise<string>((done) =>
      execFile(
        process.execPath,
        ['lint', '--no-script', '--flavor=oxlint', '--format', 'json', 'a.tsx'],
        { cwd: dir },
        (_error, stdout) => done(stdout)
      )
    )
    return JSON.parse(out)
      .diagnostics.map(
        (d: any) => `${d.code.match(/\((.+)\)/)[1]}:${d.labels[0].span.line}`
      )
      .sort()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

const cases: Array<[string, string, string[], string[]?]> = [
  [
    'a plain element is fine',
    'const a = <div id="a"><span>{x}</span></div>',
    [],
  ],
  [
    'every control',
    'const a = <button />\nconst b = <select />\nconst c = <table />',
    ['no-raw-control:1', 'no-raw-control:2', 'no-raw-control:3'],
  ],
  ['a hidden input is fine', 'const a = <input type="hidden" name="id" />', []],
  [
    'a class, a style and spread props',
    'const a = <div className="flex" />\nconst b = <span style={{ color }} />\nconst c = <p {...rest} />',
    ['no-own-look:1', 'no-own-look:2', 'no-own-look:3'],
  ],
  [
    'the page itself may carry classes',
    'const a = <html className={theme}><body className="bg-page" /></html>',
    [],
  ],
  [
    'a reason allows a control',
    '// own-part: sits inside the 3D scene\nconst a = <button className="x" />',
    [],
  ],
  [
    'a reason in JSX',
    'const a = (\n  <div>\n    {/* own-part: no component draws this bar */}\n    <i className="h-2" />\n  </div>\n)',
    [],
  ],
  [
    'a reason over several lines',
    '// own-part: the bar is\n// the length in time\nconst a = <i className="h-2" />',
    [],
  ],
  [
    'an empty reason is refused, once',
    '// own-part:\nconst a = <i className="h-2" />',
    ['no-own-look:2'],
  ],
  [
    'a reason covers the look inside, not a control',
    '// own-part: a chart\nconst a = <svg className="c">\n  <path className="p" />\n  <button />\n</svg>',
    ['no-raw-control:4'],
  ],
  [
    'a reason does not cover what is beside it',
    'const a = (\n  <>\n    {/* own-part: a bar */}\n    <i className="a" />\n    <i className="b" />\n  </>\n)',
    ['no-own-look:5'],
  ],
  [
    'a reason that excuses nothing',
    '// own-part: was a button\nconst a = <div />',
    ['no-idle-own-part:1'],
  ],
  [
    'a library component keeps its look',
    "import { Card } from '@/components/ui/card'\nconst a = <Card className=\"mt-4 w-full text-start\" />\nconst b = <Card className={cn('mt-4', on && 'md:hover:bg-ink')} />\nconst c = <Card style={{ top }} />",
    ['no-own-look:3', 'no-own-look:4'],
  ],
  [
    'a colon inside an arbitrary value is not a variant',
    'import { Card } from \'@/components/ui/card\'\nconst a = <Card className="w-[calc(var(--a:b)-1px)] [&>svg]:size-4" />',
    [],
  ],
  [
    'a component from elsewhere is left alone',
    'import { Icon } from \'icons\'\nconst a = <Icon className="text-good" />',
    [],
  ],
  [
    'a style prop that is a word is not CSS',
    "import { Choices } from '@/components/ui/choices'\nconst a = <Choices style={many ? 'auto' : 'chips'} />",
    [],
  ],
  [
    'another library can be named',
    'import { Card } from \'@acme/ui\'\nconst a = <Card className="bg-red-500" />',
    ['no-own-look:2'],
    ['@acme/ui'],
  ],
]

for (const [name, code, expected, blocks] of cases) {
  test(name, async () => {
    assert.deepEqual(await lint(code, blocks), expected)
  })
}
