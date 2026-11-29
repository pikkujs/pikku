import assert from 'node:assert'
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { checkKnowledgeResources } from '../src/check-resources.js'
import type { ResourcePrefix } from '../src/resource-uri.js'

const project = async (files: Record<string, unknown>): Promise<string> => {
  const root = await mkdtemp(join(tmpdir(), 'pikku-check-'))
  for (const [rel, contents] of Object.entries(files)) {
    const full = join(root, rel)
    await mkdir(join(full, '..'), { recursive: true })
    await writeFile(
      full,
      typeof contents === 'string' ? contents : JSON.stringify(contents),
      'utf8'
    )
  }
  return root
}

const check = (root: string) =>
  checkKnowledgeResources(root, join(root, '.pikku'))

const FUNC_META = {
  '.pikku/function/pikku-functions-meta.gen.json': {
    createEntry: {},
    listEntries: {},
  },
}

describe('checkKnowledgeResources', () => {
  test('passes when every resource resolves', async () => {
    const root = await project({
      ...FUNC_META,
      'knowledge/features/01-a.md':
        '---\ntype: feature\nresource: func:createEntry, func:listEntries\n---\nx',
    })
    const result = await check(root)
    assert.deepEqual(result.problems, [])
    assert.equal(result.ok, true)
    assert.equal(result.notes, 1)
    assert.equal(result.checked, 2)
  })

  test('reports a dangling id — the note survived a rename the code did not keep', async () => {
    const root = await project({
      ...FUNC_META,
      'knowledge/features/01-a.md':
        '---\ntype: feature\nresource: func:createEntrey\n---\nx',
    })
    const result = await check(root)
    assert.equal(result.ok, false)
    assert.equal(result.problems.length, 1)
    assert.equal(result.problems[0]!.reason, 'dangling')
    assert.match(result.problems[0]!.detail, /no func named "createEntrey"/)
  })

  test('reports an invented kind separately from drift', async () => {
    const root = await project({
      ...FUNC_META,
      'knowledge/entities/a.md':
        '---\ntype: entity\nresource: service:kysely\n---\nx',
    })
    const result = await check(root)
    assert.equal(result.problems[0]!.reason, 'unknown-prefix')
    assert.match(result.problems[0]!.detail, /the kinds are func, workflow/)
  })

  test('skips a prefix this project has no meta for rather than failing it', async () => {
    // Fails CLOSED on drift, OPEN on ignorance. A project with no queues that
    // mentions one is unverifiable, not wrong — reporting it would train everyone
    // to ignore the check.
    const root = await project({
      ...FUNC_META,
      'knowledge/features/01-a.md':
        '---\ntype: feature\nresource: queue:nightly-digest\n---\nx',
    })
    const result = await check(root)
    assert.equal(result.ok, true)
    assert.equal(result.skipped, 1)
    assert.equal(result.checked, 0)
  })

  test('checks a resolvable prefix even when another in the same note is skipped', async () => {
    const root = await project({
      ...FUNC_META,
      'knowledge/features/01-a.md':
        '---\ntype: feature\nresource: queue:nightly, func:gone\n---\nx',
    })
    const result = await check(root)
    assert.equal(result.skipped, 1)
    assert.equal(result.checked, 1)
    assert.equal(result.problems.length, 1)
    assert.equal(result.problems[0]!.uri, 'func:gone')
  })

  test('counts only the notes that carry a resource', async () => {
    const root = await project({
      ...FUNC_META,
      'knowledge/index.md': '---\ntype: overview\n---\nx',
      'knowledge/features/01-a.md':
        '---\ntype: feature\nresource: func:createEntry\n---\nx',
    })
    assert.equal((await check(root)).notes, 1)
  })

  test('a table no migration has created yet is pending, not a problem', async () => {
    const root = await project({
      ...FUNC_META,
      '.pikku/db/pikku-db-schema.gen.json': { tables: [{ name: 'entry' }] },
      'knowledge/entities/day.md':
        '---\ntype: entity\nresource: table:entry, table:day\n---\nx',
    })
    const result = await check(root)
    assert.equal(result.ok, true)
    assert.deepEqual(result.problems, [])
    assert.deepEqual(result.pending, [
      {
        path: 'knowledge/entities/day.md',
        uri: 'table:day',
        detail: 'no table "day" exists yet',
      },
    ])
  })

  test('a project with no knowledge base is ok, and all orphan', async () => {
    const root = await project(FUNC_META)
    assert.deepEqual(await check(root), {
      ok: true,
      notes: 0,
      checked: 0,
      skipped: 0,
      problems: [],
      orphans: [
        { uri: 'func:createEntry', prefix: 'func', id: 'createEntry' },
        { uri: 'func:listEntries', prefix: 'func', id: 'listEntries' },
      ],
      pending: [],
    })
  })

  test('reports the note path, which is what the reader has to go fix', async () => {
    const root = await project({
      ...FUNC_META,
      'knowledge/decisions/why.md':
        '---\ntype: decision\nresource: func:gone\n---\nx',
    })
    const result = await check(root)
    assert.equal(
      result.problems[0]!.path,
      join('knowledge', 'decisions', 'why.md')
    )
  })
})

describe('resource URIs in the prose', () => {
  test('an inline link is checked like a resource field', async () => {
    const root = await project({
      ...FUNC_META,
      'knowledge/features/01-a.md':
        '---\ntype: feature\n---\nWritten by [createEntry](func:createEntry).',
    })
    const result = await check(root)
    assert.deepEqual(result.problems, [])
    assert.equal(result.checked, 1)
  })

  test('an inline link to a function nobody exports is drift', async () => {
    const root = await project({
      ...FUNC_META,
      'knowledge/features/01-a.md':
        '---\ntype: feature\n---\nWritten by [saveEntry](func:saveEntry).',
    })
    const result = await check(root)
    assert.equal(result.problems.length, 1)
    assert.equal(result.problems[0]?.reason, 'dangling')
    assert.equal(result.problems[0]?.uri, 'func:saveEntry')
  })

  test('a mistyped kind is reported rather than passed over', async () => {
    const root = await project({
      ...FUNC_META,
      'knowledge/features/01-a.md':
        '---\ntype: feature\n---\nWritten by [createEntry](fun:createEntry).',
    })
    const result = await check(root)
    assert.equal(result.problems[0]?.reason, 'unknown-prefix')
  })

  test('ordinary links are left alone', async () => {
    const root = await project({
      ...FUNC_META,
      'knowledge/features/01-a.md': [
        '---',
        'type: feature',
        '---',
        'See [the docs](https://pikku.dev/docs), the [decision](../decisions/why.md),',
        'the [section](#how-it-works) and [us](mailto:hi@example.com).',
      ].join('\n'),
    })
    const result = await check(root)
    assert.deepEqual(result.problems, [])
  })

  test('an example inside code is an example, not a claim', async () => {
    const root = await project({
      ...FUNC_META,
      'knowledge/features/01-a.md': [
        '---',
        'type: feature',
        '---',
        'Write it as `[label](func:someFunction)`, like this:',
        '',
        '```md',
        '[deleteEntry](func:deleteEntry)',
        '```',
      ].join('\n'),
    })
    const result = await check(root)
    assert.deepEqual(result.problems, [])
  })
})

describe('orphans', () => {
  test('reports code no note claims', async () => {
    const root = await project({
      ...FUNC_META,
      'knowledge/features/01-a.md':
        '---\ntype: feature\nresource: func:createEntry\n---\nx',
    })
    const result = await check(root)
    assert.equal(result.ok, true)
    assert.deepEqual(
      result.orphans.map((orphan) => orphan.uri),
      ['func:listEntries']
    )
  })

  test('counts an inline prose reference as a claim', async () => {
    const root = await project({
      ...FUNC_META,
      'knowledge/features/01-a.md':
        '---\ntype: feature\nresource: func:createEntry\n---\nIt lists via [listEntries](func:listEntries).',
    })
    assert.deepEqual((await check(root)).orphans, [])
  })

  test('subtracts the baseline', async () => {
    const root = await project(FUNC_META)
    const result = await checkKnowledgeResources(root, join(root, '.pikku'), {
      baseline: new Map<ResourcePrefix, Set<string>>([
        ['func', new Set(['createEntry', 'listEntries'])],
      ]),
    })
    assert.deepEqual(result.orphans, [])
  })

  test('does not report what the platform put in the project (scaffold dir read from the config)', async () => {
    const root = await project({
      '.pikku/function/pikku-functions-meta.gen.json': {
        getSession: {},
        agentCaller: {},
        checkout: {},
      },
      'pikku.config.json': { scaffold: { pikkuDir: 'src/generated' } },
      '.pikku/function/pikku-functions-meta-verbose.gen.json': {
        getSession: { sourceFile: 'src/functions/get-session.function.ts' },
        agentCaller: { sourceFile: 'src/generated/agent/agent.gen.ts' },
        checkout: { sourceFile: 'src/functions/checkout.function.ts' },
      },
      '.pikku/db/pikku-db-schema.gen.json': {
        tables: [
          { name: 'user', source: 'better-auth', origin: 'Better Auth' },
          { name: 'orders', columns: [] },
        ],
        enums: [],
      },
    })
    const result = await check(root)
    assert.deepEqual(result.orphans.map((orphan) => orphan.uri).sort(), [
      'func:checkout',
      'func:getSession',
      'table:orders',
    ])
  })

  test('without a configured scaffold dir, src/scaffold is the platform code', async () => {
    const root = await project({
      '.pikku/function/pikku-functions-meta.gen.json': {
        agentCaller: {},
        checkout: {},
      },
      '.pikku/function/pikku-functions-meta-verbose.gen.json': {
        agentCaller: {
          sourceFile: `${'ROOT'}/src/scaffold/agent/agent.gen.ts`,
        },
        checkout: {
          sourceFile: `${'ROOT'}/src/functions/checkout.function.ts`,
        },
      },
    })
    const verbose = join(
      root,
      '.pikku/function/pikku-functions-meta-verbose.gen.json'
    )
    await writeFile(
      verbose,
      (await readFile(verbose, 'utf8')).replaceAll('ROOT', root),
      'utf8'
    )
    assert.deepEqual(
      (await check(root)).orphans.map((orphan) => orphan.uri),
      ['func:checkout']
    )
  })

  test('with a main package, the platform code is src/scaffold of that package', async () => {
    const root = await project({
      '.pikku/function/pikku-functions-meta.gen.json': {
        agentCaller: {},
        checkout: {},
      },
      'package.json': { workspaces: ['packages/*'] },
      'packages/app/pikku.config.json': { main: true },
      'pikku.config.json': {},
      '.pikku/function/pikku-functions-meta-verbose.gen.json': {
        agentCaller: {
          sourceFile: `${'ROOT'}/packages/app/src/scaffold/agent/agent.gen.ts`,
        },
        checkout: {
          sourceFile: `${'ROOT'}/packages/app/src/functions/checkout.function.ts`,
        },
      },
    })
    const verbose = join(
      root,
      '.pikku/function/pikku-functions-meta-verbose.gen.json'
    )
    await writeFile(
      verbose,
      (await readFile(verbose, 'utf8')).replaceAll('ROOT', root),
      'utf8'
    )
    assert.deepEqual(
      (await check(root)).orphans.map((orphan) => orphan.uri),
      ['func:checkout']
    )
  })

  test('with a rootDir, the main package and the scaffold dir resolve against it', async () => {
    const root = await project({
      '.pikku/function/pikku-functions-meta.gen.json': {
        agentCaller: {},
        checkout: {},
      },
      'code/package.json': { workspaces: ['packages/*'] },
      'code/packages/app/pikku.config.json': { main: true },
      'pikku.config.json': { rootDir: 'code' },
      '.pikku/function/pikku-functions-meta-verbose.gen.json': {
        agentCaller: {
          sourceFile: `${'ROOT'}/code/packages/app/src/scaffold/agent/agent.gen.ts`,
        },
        checkout: {
          sourceFile: `${'ROOT'}/code/packages/app/src/functions/checkout.function.ts`,
        },
      },
    })
    const verbose = join(
      root,
      '.pikku/function/pikku-functions-meta-verbose.gen.json'
    )
    await writeFile(
      verbose,
      (await readFile(verbose, 'utf8')).replaceAll('ROOT', root),
      'utf8'
    )
    assert.deepEqual(
      (await check(root)).orphans.map((orphan) => orphan.uri),
      ['func:checkout']
    )
  })

  test('an empty orphanPrefixes turns the report off', async () => {
    const root = await project(FUNC_META)
    const result = await checkKnowledgeResources(root, join(root, '.pikku'), {
      orphanPrefixes: [],
    })
    assert.deepEqual(result.orphans, [])
  })
})
