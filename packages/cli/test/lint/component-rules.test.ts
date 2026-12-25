import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const PLUGIN = fileURLToPath(
  new URL('../../src/lint/plugin.ts', import.meta.url)
)

/** Lints `code` with `bun lint` and returns `rule:line` for each finding. */
const lint = async (code: string, blocks?: string[]): Promise<string[]> => {
  const dir = await mkdtemp(join(tmpdir(), 'pikku-components-'))
  try {
    await writeFile(
      join(dir, 'bunfig.toml'),
      [
        '[lint]',
        `plugins = [${JSON.stringify(PLUGIN)}]`,
        ...(blocks
          ? [`settings = { pikku = { blocks = ${JSON.stringify(blocks)} } }`]
          : []),
        '[lint.rules]',
        '"pikku/no-raw-control" = "error"',
        '"pikku/no-idle-own-part" = "error"',
        '"pikku/no-own-look" = "error"',
      ].join('\n')
    )
    await writeFile(join(dir, 'a.tsx'), code)
    const out = await new Promise<string>((done) =>
      execFile(
        process.execPath,
        ['lint', '--no-script', '--format', 'json', 'a.tsx'],
        { cwd: dir },
        (_error, stdout) => done(stdout)
      )
    )
    return JSON.parse(out)
      .flatMap((file: any) => file.messages)
      .filter((m: any) => m.ruleId?.startsWith('pikku/'))
      .map((m: any) => `${m.ruleId.slice('pikku/'.length)}:${m.line}`)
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
  [
    'a reason works for another library too',
    'import { Card } from \'@acme/ui\'\n// own-part: the brand needs it\nconst a = <Card className="bg-red-500" />',
    [],
    ['@acme/ui'],
  ],
  [
    'a reason inside a string is not a comment',
    "const s = '// own-part: a string'\nconst a = <button />",
    ['no-raw-control:2'],
  ],
  [
    'a reason between tags is page text, not a comment',
    'const a = (\n  <div>\n    // own-part: shown to the user\n    <button />\n  </div>\n)',
    ['no-raw-control:4'],
  ],
  [
    'an empty reason does not borrow the next comment',
    '// own-part:\n// a remark\nconst a = <button />',
    ['no-raw-control:3'],
  ],
  [
    'a comment for a tool may stand between',
    '// own-part: a map\n// eslint-disable-next-line react/button-has-type\nconst a = <button />',
    [],
  ],
  [
    'a comment after code excuses nothing',
    'const b = <div /> // own-part: about b\nconst a = <button />',
    ['no-raw-control:2'],
  ],
  [
    'a reason survives the formatter moving the element down',
    '// own-part: a bar\nexport const Bar = ({ width }) => (\n  <i className="h-2" />\n)\nexport const B = () => (\n  <div>\n    {/* own-part: a row */}\n    {items.map((i) => (\n      <button key={i} />\n    ))}\n  </div>\n)',
    [],
  ],
  [
    'a reason above a whole component is too far from its element',
    '// own-part: all of it\nexport const Page = () => {\n  return <button />\n}',
    ['no-idle-own-part:1', 'no-raw-control:3'],
  ],
  [
    'a reason above a plain element does not reach inside it',
    '// own-part: a form\nconst a = <div><button /></div>',
    ['no-idle-own-part:1', 'no-raw-control:2'],
  ],
  [
    'words that are not classes',
    "import { Card } from '../components/ui/card'\nconst a = <Card className={variant === 'outline' ? 'mt-2' : styles['to-top']} />\nconst b = <Card className=\"border-spacing-2\" />",
    [],
  ],
  [
    'a class switched on by a condition',
    "import { Card } from '../components/ui/card'\nconst a = <Card className={cn({ italic: on })} />",
    ['no-own-look:2'],
  ],
  [
    'an animated element is still an element',
    'const a = <motion.button />\nconst b = <motion.div style={{ x }} />',
    ['no-own-look:2', 'no-raw-control:1'],
  ],
]

for (const [name, code, expected, blocks] of cases) {
  test(name, async () => {
    assert.deepEqual(await lint(code, blocks), expected)
  })
}
