import { after, describe, test } from 'node:test'
import assert from 'node:assert'
import { mock } from 'bun:test'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as changesLib from '../../src/lib/changes.js'
import * as gitLib from '@pikku/cli/addon-support'

/**
 * The commands themselves, not the helpers they call: what reaches
 * `rpc.invoke` is the whole of what cloud API sees, so the defaults each
 * command fills in — the claimant, the lease, the git metadata, the encoded
 * image — are only ever true at this boundary.
 *
 * `changesContext` and the git probes are replaced because both read the
 * machine: an auth token from `~/.pikkustudio/auth.json` and whatever branch the
 * checkout running the suite happens to be on.
 */
const invoked: { name: string; data: any }[] = []

let respond: (name: string, data: any) => unknown = () => ({ ok: true })

let projectId: string | null = 'proj_linked'
let git: { repo: boolean; branch: string; sha: string } = {
  repo: true,
  branch: 'fix/1677-changes',
  sha: 'abc1234def5678',
}

await mock.module('../../src/lib/changes.js', () => ({
  ...changesLib,
  changesContext: async (_apiUrl?: string, projectIdOverride?: string) => ({
    rpc: {
      invoke: async (name: string, data: unknown) => {
        invoked.push({ name, data })
        return respond(name, data)
      },
    },
    projectId: projectIdOverride ?? projectId,
  }),
}))

/**
 * The real probes, snapshotted before the mock takes their place.
 *
 * `mock.module` replaces the module for the whole process and is never undone,
 * so this mock outlives the file that installs it: every test file that runs
 * after this one gets it too. That makes both halves below load-bearing. The
 * spread keeps the exports this file does not fake — `isTracked` among them —
 * pointing at the real implementations instead of becoming `undefined`, and
 * `gitOverride` hands the real probes back once these tests are done. Without
 * the second part `isGitRepo` keeps answering `git.repo`, left `true` by the
 * last test here, and a later suite asking about a bare temporary directory is
 * told it is a git repository.
 */
const realGit = { ...gitLib }

/** Whether the faked answers above are still in force. */
let gitOverride = true

await mock.module('@pikku/cli/addon-support', () => ({
  ...realGit,
  isGitRepo: async (cwd?: string) =>
    gitOverride ? git.repo : realGit.isGitRepo(cwd),
  currentBranch: async (cwd?: string) =>
    gitOverride ? git.branch : realGit.currentBranch(cwd),
  headSha: async (cwd?: string) =>
    gitOverride ? git.sha : realGit.headSha(cwd),
}))

after(() => {
  gitOverride = false
})

const { ChangesClaim } =
  await import('../../src/functions/changes-claim.function.js')
const { ChangesAsk } =
  await import('../../src/functions/changes-ask.function.js')
const { ChangesDone } =
  await import('../../src/functions/changes-done.function.js')
const { ChangesShot } =
  await import('../../src/functions/changes-shot.function.js')
const { ChangesFile } =
  await import('../../src/functions/changes-file.function.js')
const { ChangesReply } =
  await import('../../src/functions/changes-reply.function.js')
const { ChangesShow } =
  await import('../../src/functions/changes-show.function.js')
const { ChangesBacklog, ChangesReady, ChangesStart } =
  await import('../../src/functions/changes-move.function.js')
const { clockTime } = changesLib

const sent = async (run: () => Promise<unknown>) => {
  invoked.length = 0
  await run()
  assert.strictEqual(invoked.length, 1, 'expected exactly one RPC')
  return invoked[0]!
}

describe('changes claim', () => {
  test('sends the linked project, a normalized id list and the defaults', async () => {
    const { name, data } = await sent(() =>
      ChangesClaim.func(
        {} as any,
        {
          changeIds: ['chg_1, chg_2', ' chg_3 '],
          needsPlan: false,
        } as any
      )
    )
    assert.strictEqual(name, 'claimChanges')
    assert.strictEqual(data.projectId, 'proj_linked')
    assert.deepStrictEqual(data.changeIds, ['chg_1', 'chg_2', 'chg_3'])
    assert.strictEqual(data.claimedBy, 'pikku-cli')
    assert.strictEqual(data.leaseMinutes, 30)
  })

  test('--project-id wins over the linked checkout', async () => {
    const { data } = await sent(() =>
      ChangesClaim.func(
        {} as any,
        { projectId: 'proj_flag', needsPlan: false } as any
      )
    )
    assert.strictEqual(data.projectId, 'proj_flag')
  })

  test('claiming a group again without --claimed-by keeps who holds it', async () => {
    respond = (name) =>
      name === 'listChanges'
        ? {
            groups: [{ groupId: 'g1', claimedBy: 'studio-builder:shop' }],
            changes: [],
          }
        : { group: { groupId: 'g1', title: 'x' }, changes: [] }
    try {
      invoked.length = 0
      await ChangesClaim.func(
        {} as any,
        { groupId: 'g1', creates: ['orders'] } as any
      )
      const claim = invoked.find((i) => i.name === 'claimChanges')!
      assert.strictEqual(claim.data.claimedBy, 'studio-builder:shop')
      invoked.length = 0
      await ChangesClaim.func(
        {} as any,
        { groupId: 'g1', claimedBy: 'someone', needsPlan: false } as any
      )
      assert.strictEqual(
        invoked.find((i) => i.name === 'claimChanges')!.data.claimedBy,
        'someone'
      )
    } finally {
      respond = () => ({ ok: true })
    }
  })

  test('refuses to claim when nothing says which project', async () => {
    projectId = null
    try {
      await assert.rejects(
        ChangesClaim.func({} as any, {} as any),
        /No project is linked/
      )
    } finally {
      projectId = 'proj_linked'
    }
  })
})

describe('a session that only files changes', () => {
  test('cannot claim, and nothing reaches the api', async () => {
    const before = invoked.length
    process.env.PIKKU_CHANGES_FILING_ONLY = '1'
    try {
      await assert.rejects(
        ChangesClaim.func({} as any, { changeIds: ['chg_1'] } as any),
        /only files changes/
      )
    } finally {
      delete process.env.PIKKU_CHANGES_FILING_ONLY
    }
    assert.strictEqual(invoked.length, before)
  })
})

describe('changes claim, refused', () => {
  const HELD = '5f0f6a4e-0000-4000-8000-000000000001'
  const TAKEN = '5f0f6a4e-0000-4000-8000-000000000002'
  const heldUntil = new Date(Date.now() + 40_000)
  const leaseEnds = new Date(Date.now() + 20 * 60_000)

  test('a 409 names why each item could not be taken, and when it can', async () => {
    respond = (name, data) => {
      if (name === 'claimChanges')
        throw Object.assign(
          new Error('already claimed by another group: #4 by other-agent'),
          { status: 409 }
        )
      if (data.changeId === '#3')
        return {
          change: {
            changeId: HELD,
            shortId: '3',
            status: 'ready',
            held: true,
            heldUntil: heldUntil.toISOString(),
          },
        }
      if (data.changeId === TAKEN)
        return {
          change: {
            changeId: TAKEN,
            shortId: '4',
            status: 'ready',
            held: false,
            heldUntil: leaseEnds.toISOString(),
          },
        }
      throw Object.assign(new Error('change not found'), { status: 404 })
    }
    try {
      invoked.length = 0
      await assert.rejects(
        ChangesClaim.func(
          {} as any,
          { changeIds: ['#3', TAKEN, '#99'], needsPlan: false } as any
        ),
        (error: Error) => {
          assert.match(
            error.message,
            new RegExp(
              `#3: still held for the person filing it — claimable at ${clockTime(heldUntil)}`
            )
          )
          assert.match(
            error.message,
            new RegExp(
              `#4: ready, inside another group's lease — claimable at ${clockTime(leaseEnds)}`
            )
          )
          assert.match(error.message, /#99: not found in this project/)
          assert.match(error.message, /already claimed .* other-agent/)
          assert.match(error.message, /changes wait --claim/)
          return true
        }
      )
      const lookups = invoked.filter((call) => call.name === 'getChange')
      assert.deepStrictEqual(
        lookups.map((call) => call.data),
        [
          { changeId: '#3', projectId: 'proj_linked' },
          { changeId: TAKEN },
          { changeId: '#99', projectId: 'proj_linked' },
        ]
      )
      assert.ok(!invoked.some((call) => call.name === 'listChanges'))
    } finally {
      respond = () => ({ ok: true })
    }
  })

  test('short ids go to cloud as they are, to look up in the project', async () => {
    invoked.length = 0
    await ChangesClaim.func(
      {} as any,
      { changeIds: ['#3', '4'], needsPlan: false } as any
    )
    assert.deepStrictEqual(
      invoked.map((call) => call.name),
      ['claimChanges']
    )
    assert.deepStrictEqual(invoked[0]!.data.changeIds, ['#3', '4'])
  })
})

describe('changes ask', () => {
  test('sends the question with a default author', async () => {
    const { name, data } = await sent(() =>
      ChangesAsk.func(
        {} as any,
        {
          changeId: 'chg_1',
          question: 'Which total?',
        } as any
      )
    )
    assert.strictEqual(name, 'askChangeQuestion')
    assert.deepStrictEqual(data, {
      changeId: 'chg_1',
      question: 'Which total?',
      authorName: 'pikku-cli',
    })
  })

  test('a short id is sent with the linked project', async () => {
    const { data } = await sent(() =>
      ChangesAsk.func({} as any, { changeId: '#7', question: 'Which?' } as any)
    )
    assert.strictEqual(data.changeId, '#7')
    assert.strictEqual(data.projectId, 'proj_linked')
  })

  // The CLI runs no input schema, so these are the function's own refusals.
  test('a blank question never reaches the api', async () => {
    invoked.length = 0
    for (const question of ['', '   '])
      await assert.rejects(
        ChangesAsk.func({} as any, { changeId: 'chg_1', question } as any),
        /the question is empty/
      )
    assert.strictEqual(invoked.length, 0)
  })

  test('a blank option never reaches the api', async () => {
    invoked.length = 0
    await assert.rejects(
      ChangesAsk.func(
        {} as any,
        { changeId: 'chg_1', question: 'Which?', option: ['a', ' '] } as any
      ),
      /An --option is empty/
    )
    assert.strictEqual(invoked.length, 0)
  })

  test('the question and its options travel trimmed', async () => {
    const { data } = await sent(() =>
      ChangesAsk.func(
        {} as any,
        {
          changeId: 'chg_1',
          question: '  Grouped or per-line?  ',
          option: [' Grouped ', 'Per line'],
        } as any
      )
    )
    assert.strictEqual(data.question, 'Grouped or per-line?')
    assert.deepStrictEqual(data.option, ['Grouped', 'Per line'])
  })
})

describe('changes done', () => {
  test('outside a repo it sends neither, rather than guessing', async () => {
    git = { repo: false, branch: '', sha: '' }
    try {
      const { data } = await sent(() =>
        ChangesDone.func({} as any, { changeId: 'chg_1' } as any)
      )
      assert.strictEqual(data.branch, undefined)
      assert.strictEqual(data.headCommit, undefined)
    } finally {
      git = { repo: true, branch: 'fix/1677-changes', sha: 'abc1234def5678' }
    }
  })
})

describe('changes file', () => {
  test('sends the named stage and drops what was not given', async () => {
    const { name, data } = await sent(() =>
      ChangesFile.func(
        {} as any,
        {
          stageId: 'stage_1',
          title: 'Drop the days-free figure',
          route: '/availability',
        } as any
      )
    )
    assert.strictEqual(name, 'createChange')
    assert.strictEqual(data.stageId, 'stage_1')
    assert.strictEqual(data.route, '/availability')
    assert.strictEqual(data.body, undefined)
  })

  test('a builder of a parallel loop files to the backlog unless PIKKU_CHANGES_BUILDER_FILE_READY=1; a serial builder files ready', async () => {
    projectId = 'local'
    process.env.PIKKU_CHANGES_BUILDER = '1'
    try {
      // serial (no PIKKU_CHANGES_PARALLEL): ready, as before
      const { data: serial } = await sent(() =>
        ChangesFile.func({} as any, { title: 'Add a blog' } as any)
      )
      assert.strictEqual(serial.backlog, undefined)
      process.env.PIKKU_CHANGES_PARALLEL = '1'
      const { data } = await sent(() =>
        ChangesFile.func({} as any, { title: 'Add a blog' } as any)
      )
      assert.strictEqual(data.backlog, true)
      process.env.PIKKU_CHANGES_BUILDER_FILE_READY = '1'
      const { data: ready } = await sent(() =>
        ChangesFile.func({} as any, { title: 'Add a blog' } as any)
      )
      assert.strictEqual(ready.backlog, undefined)
    } finally {
      projectId = 'proj_linked'
      delete process.env.PIKKU_CHANGES_BUILDER
      delete process.env.PIKKU_CHANGES_PARALLEL
      delete process.env.PIKKU_CHANGES_BUILDER_FILE_READY
    }
    const { data } = await sent(() =>
      ChangesFile.func({} as any, { title: 'Add a blog' } as any)
    )
    assert.strictEqual(data.backlog, undefined)
  })

  test('--pages writes the Pages: line done holds the change to; in a clone at most 5', async () => {
    const { data } = await sent(() =>
      ChangesFile.func(
        {} as any,
        {
          title: 'About page',
          body: 'The about page as on the original.',
          pages: '/about, /',
        } as any
      )
    )
    assert.strictEqual(
      data.body,
      'The about page as on the original.\n\nPages: /about, /'
    )
    // a project rebuilt from an original (a pikku.config.json and a capture folder)
    const dir = await mkdtemp(join(tmpdir(), 'pikku-file-clone-'))
    execFileSync('git', ['init', '-q'], { cwd: dir })
    await writeFile(join(dir, 'pikku.config.json'), '{}')
    await mkdir(join(dir, 'artifacts', 'references', 'example.com'), {
      recursive: true,
    })
    const home = process.cwd()
    process.chdir(dir)
    try {
      await assert.rejects(
        ChangesFile.func(
          {} as any,
          { title: 'Pages', pages: '/a,/b,/c,/d,/e,/f' } as any
        ),
        /--pages names 6 pages[\s\S]*at most 5/
      )
      const { data: two } = await sent(() =>
        ChangesFile.func({} as any, { title: 'Pages', pages: '/a,/b' } as any)
      )
      assert.strictEqual(two.body, 'Pages: /a, /b')
    } finally {
      process.chdir(home)
    }
    await assert.rejects(
      ChangesFile.func({} as any, { title: 'x', pages: 'about' } as any),
      /route paths starting with \//
    )
    await assert.rejects(
      ChangesFile.func(
        {} as any,
        { title: 'x', body: 'Body.\n\nPages: /a', pages: '/b' } as any
      ),
      /already has a Pages: line/
    )
  })

  test('reads the body from a file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pikku-file-'))
    const path = join(dir, 'body.md')
    await writeFile(path, '  one\n\ntwo  \n')
    const { data } = await sent(() =>
      ChangesFile.func(
        {} as any,
        { stageId: 'stage_1', title: 'Two paragraphs', bodyFile: path } as any
      )
    )
    assert.strictEqual(data.body, 'one\n\ntwo')
  })

  test('refuses both body flags at once', async () => {
    await assert.rejects(
      () =>
        ChangesFile.func(
          {} as any,
          {
            stageId: 'stage_1',
            title: 'Ambiguous',
            body: 'inline',
            bodyFile: '/tmp/nope.md',
          } as any
        ) as Promise<unknown>,
      /not both/
    )
  })

  test('a blank title never reaches the api', async () => {
    invoked.length = 0
    await assert.rejects(
      ChangesFile.func({} as any, { stageId: 'stage_1', title: '  ' } as any),
      /Give the item a title/
    )
    assert.strictEqual(invoked.length, 0)
  })

  test('the title travels trimmed', async () => {
    const { data } = await sent(() =>
      ChangesFile.func(
        {} as any,
        { stageId: 'stage_1', title: '  Drop the figure  ' } as any
      )
    )
    assert.strictEqual(data.title, 'Drop the figure')
  })

  test('--plan files every change, dependencies as the ids filed before', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pikku-plan-'))
    const path = join(dir, 'plan.json')
    const outcome = 'Done when you can see it on the recipes page.'
    await writeFile(
      path,
      JSON.stringify([
        {
          ref: 'data',
          title: 'Recipes are kept',
          body: `Store recipes. Declare listRecipes with mock: true. ${outcome}`,
          specialist: 'build',
          dependsOn: [],
        },
        {
          ref: 'list',
          title: 'The recipe list',
          body: `A page listing every recipe. ${outcome}`,
          specialist: 'frontend',
          dependsOn: ['data'],
        },
      ])
    )
    let next = 0
    respond = (name, data) =>
      name === 'createChange'
        ? {
            change: {
              changeId: `chg_${++next}`,
              shortId: String(next),
              title: data.title,
            },
          }
        : { ok: true }
    try {
      invoked.length = 0
      const result = (await ChangesFile.func(
        {} as any,
        { plan: path } as any
      )) as any
      assert.deepStrictEqual(
        invoked.map((i) => [i.data.title, i.data.specialist, i.data.dependsOn]),
        [
          ['Recipes are kept', 'build', undefined],
          ['The recipe list', 'frontend', ['chg_1']],
        ]
      )
      assert.deepStrictEqual(
        result.filed.map((f: any) => f.ref),
        ['data', 'list']
      )
    } finally {
      respond = () => ({ ok: true })
    }
  })

  test('an invalid --plan files nothing', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pikku-plan-'))
    const path = join(dir, 'plan.json')
    await writeFile(
      path,
      JSON.stringify([
        { ref: 'list', title: 'The list', body: 'A page.', dependsOn: ['x'] },
      ])
    )
    invoked.length = 0
    await assert.rejects(
      ChangesFile.func({} as any, { plan: path } as any),
      /The plan was not filed[\s\S]*"specialist" must be one of/
    )
    assert.strictEqual(invoked.length, 0)
  })

  test('--plan refuses the single-change flags beside it', async () => {
    await assert.rejects(
      ChangesFile.func(
        {} as any,
        { plan: '/tmp/plan.json', title: 'x', dependsOn: ['1'] } as any
      ),
      /drop --title, --depends-on/
    )
  })
})

describe('changes shot', () => {
  const image = async (name: string, bytes: Buffer) => {
    const dir = await mkdtemp(join(tmpdir(), 'pikku-shot-'))
    const path = join(dir, name)
    await writeFile(path, bytes)
    return path
  }

  test('reads the file, encodes it, and infers the type from the name', async () => {
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a])
    const path = await image('variant.PNG', bytes)
    const { name, data } = await sent(() =>
      ChangesShot.func(
        {} as any,
        {
          changeId: 'chg_1',
          label: 'option a',
          image: path,
        } as any
      )
    )
    assert.strictEqual(name, 'attachChangeShot')
    assert.strictEqual(data.contentType, 'image/png')
    assert.strictEqual(data.imageBase64, bytes.toString('base64'))
    assert.strictEqual(data.kind, 'option')
  })

  test('--content-type wins over the extension', async () => {
    const path = await image('variant.png', Buffer.from([1, 2, 3]))
    const { data } = await sent(() =>
      ChangesShot.func(
        {} as any,
        {
          changeId: 'chg_1',
          label: 'evidence',
          image: path,
          contentType: 'image/webp',
          kind: 'evidence',
        } as any
      )
    )
    assert.strictEqual(data.contentType, 'image/webp')
    assert.strictEqual(data.kind, 'evidence')
  })

  test('--image-base64 still goes straight through', async () => {
    const { data } = await sent(() =>
      ChangesShot.func(
        {} as any,
        {
          changeId: 'chg_1',
          label: 'option a',
          imageBase64: 'AAEC',
        } as any
      )
    )
    assert.strictEqual(data.imageBase64, 'AAEC')
    assert.strictEqual(data.contentType, 'image/png')
  })

  test('a name that implies nothing is refused before anything is read', async () => {
    const path = await image('variant.gif', Buffer.from([1]))
    invoked.length = 0
    await assert.rejects(
      ChangesShot.func(
        {} as any,
        {
          changeId: 'chg_1',
          label: 'option a',
          image: path,
        } as any
      ),
      /pass --content-type/
    )
    assert.strictEqual(invoked.length, 0)
  })

  test('neither --image nor --image-base64 is refused', async () => {
    await assert.rejects(
      ChangesShot.func(
        {} as any,
        {
          changeId: 'chg_1',
          label: 'option a',
        } as any
      ),
      /--image <path> or --image-base64/
    )
  })
})

describe('changes show', () => {
  test('looks a short id up on the server, not by listing the project', async () => {
    const before = respond
    respond = (name) =>
      name === 'getChange'
        ? { change: { changeId: '243', waitsOn: [] }, thread: [] }
        : { ok: true }
    try {
      const { name, data } = await sent(() =>
        ChangesShow.func({} as any, { changeId: '243' } as any)
      )
      assert.strictEqual(name, 'getChange')
      assert.deepStrictEqual(data, {
        changeId: '243',
        projectId: 'proj_linked',
      })
    } finally {
      respond = before
    }
  })
})

describe('changes reply', () => {
  test('sends the message with a default author and no image', async () => {
    const { name, data } = await sent(() =>
      ChangesReply.func(
        {} as any,
        {
          changeId: '#4',
          message: 'Not doing this: the copy comes from the CMS.',
        } as any
      )
    )
    assert.strictEqual(name, 'replyToChange')
    assert.deepStrictEqual(data, {
      changeId: '#4',
      projectId: 'proj_linked',
      body: 'Not doing this: the copy comes from the CMS.',
      authorName: 'pikku-cli',
      contentType: 'image/png',
      imageLabel: 'screenshot',
    })
  })

  test('reads an image, encodes it and infers its type', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pikku-reply-'))
    const path = join(dir, 'staging.jpg')
    const bytes = Buffer.from([0xff, 0xd8, 0xff])
    await writeFile(path, bytes)
    const { data } = await sent(() =>
      ChangesReply.func(
        {} as any,
        {
          changeId: 'chg_1',
          message: 'Cannot reproduce on staging.',
          image: path,
          imageLabel: 'staging @ abc123',
          authorName: 'claude-code',
        } as any
      )
    )
    assert.strictEqual(data.changeId, 'chg_1')
    assert.strictEqual(data.projectId, undefined)
    assert.strictEqual(data.imageBase64, bytes.toString('base64'))
    assert.strictEqual(data.contentType, 'image/jpeg')
    assert.strictEqual(data.imageLabel, 'staging @ abc123')
    assert.strictEqual(data.authorName, 'claude-code')
  })

  test('an image whose name implies nothing is refused before anything is sent', async () => {
    invoked.length = 0
    await assert.rejects(
      ChangesReply.func(
        {} as any,
        { changeId: 'chg_1', message: 'see', image: '/tmp/shot.gif' } as any
      ),
      /pass --content-type/
    )
    assert.strictEqual(invoked.length, 0)
  })

  test('a blank message never reaches the api', async () => {
    invoked.length = 0
    await assert.rejects(
      ChangesReply.func({} as any, { changeId: 'chg_1', message: '  ' } as any),
      /the message is empty/
    )
    assert.strictEqual(invoked.length, 0)
  })

  test('the message travels trimmed', async () => {
    const { data } = await sent(() =>
      ChangesReply.func(
        {} as any,
        { changeId: 'chg_1', message: '  Blocked on X.  ' } as any
      )
    )
    assert.strictEqual(data.body, 'Blocked on X.')
  })
})

describe('changes backlog, ready and start on a hosted project', () => {
  test('backlog is refused before anything reaches the api', async () => {
    invoked.length = 0
    await assert.rejects(
      ChangesBacklog.func({} as any, { changeIds: ['3'] } as any),
      /The backlog is kept in the local changes queue/
    )
    assert.strictEqual(invoked.length, 0)
  })

  test('ready is refused before anything reaches the api', async () => {
    invoked.length = 0
    await assert.rejects(
      ChangesReady.func({} as any, { changeIds: ['3'] } as any),
      /The backlog is kept in the local changes queue/
    )
    assert.strictEqual(invoked.length, 0)
  })

  test('file --backlog is refused before anything reaches the api', async () => {
    invoked.length = 0
    await assert.rejects(
      ChangesFile.func(
        {} as any,
        { stageId: 'stage_1', title: 'Later', backlog: true } as any
      ),
      /The backlog is kept in the local changes queue/
    )
    assert.strictEqual(invoked.length, 0)
  })

  test('start sends the hosted in_progress update', async () => {
    respond = () => ({
      change: { shortId: '3', title: 'Begin', status: 'in_progress' },
    })
    try {
      const { name, data } = await sent(() =>
        ChangesStart.func({} as any, { changeIds: ['3'] } as any)
      )
      assert.strictEqual(name, 'updateChange')
      assert.deepStrictEqual(data, { changeId: '3', status: 'in_progress' })
    } finally {
      respond = () => ({ ok: true })
    }
  })
})
