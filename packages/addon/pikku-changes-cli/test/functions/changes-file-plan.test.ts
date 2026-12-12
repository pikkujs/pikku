import { afterEach, beforeEach, describe, test } from 'node:test'
import assert from 'node:assert'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ChangesFile } from '../../src/functions/changes-file.function.js'
import { localChangesRPC, localStorePath } from '../../src/lib/changes-local.js'
import {
  registerChangesBackend,
  resetChangesBackends,
} from '../../src/lib/context.js'
import { removeThrowaways, throwawayRepo } from '../lib/test-support.js'

const DEPENDS: Record<string, string[]> = {
  c1: [],
  c2: ['c1'],
  c3: ['c1', 'c2'],
  c4: ['c1'],
  c5: ['c1', 'c2', 'c3', 'c4'],
  c6: ['c1'],
  c7: ['c1', 'c2', 'c3', 'c6'],
  c8: ['c1', 'c2', 'c3', 'c7'],
  c9: ['c1', 'c2', 'c3', 'c7'],
  c10: ['c1', 'c3', 'c4', 'c6'],
}

/** A valid plan of ten changes, in a throwaway repo, as artifacts/plan.json. */
const planProject = async (): Promise<string> => {
  const plan = Object.entries(DEPENDS).map(([ref, dependsOn]) => ({
    ref,
    title: `Change ${ref}`,
    body: `Build the part called ${ref}, with its tables and functions declared mock: true where a screen calls them. Done when you can see it working and use it from the screen that needs it, with nothing left to do by hand.`,
    specialist: ref === 'c1' || ref === 'c2' ? 'build' : 'frontend',
    dependsOn,
  }))
  return await throwawayRepo({
    'artifacts/plan.json': JSON.stringify(plan, null, 1),
  })
}

const here = process.cwd()
let createsBeforeDeath = Infinity

/** The local queue of the project, dying on the create after `createsBeforeDeath` of them. */
const useLocalQueue = async () => {
  const path = await localStorePath()
  const rpc = localChangesRPC(path)
  let created = 0
  registerChangesBackend(async () => ({
    projectId: 'local',
    rpc: {
      invoke: (async (name: string, data: unknown) => {
        if (name === 'createChange' && created++ >= createsBeforeDeath)
          throw new Error('killed')
        return rpc.invoke(name as 'listChanges', data as never)
      }) as typeof rpc.invoke,
    },
  }))
  return rpc
}

const listed = async (rpc: Awaited<ReturnType<typeof useLocalQueue>>) =>
  (
    await rpc.invoke('listChanges', {
      projectId: 'local',
      includeDone: true,
    })
  ).changes

let top: string
let rpc: Awaited<ReturnType<typeof useLocalQueue>>

beforeEach(async () => {
  top = await planProject()
  process.chdir(top)
  createsBeforeDeath = Infinity
  resetChangesBackends()
  rpc = await useLocalQueue()
})

afterEach(async () => {
  process.chdir(here)
  resetChangesBackends()
  await removeThrowaways()
})

const file = (flags: Record<string, unknown>) =>
  ChangesFile.func(
    {} as never,
    {
      plan: join(top, 'artifacts/plan.json'),
      ...flags,
    } as never
  ) as Promise<{ filed: Array<{ ref: string; change: any }> }>

describe('changes file --checked --plan-id', () => {
  test('--checked is accepted and files the plan', async () => {
    const result = await file({ checked: true })
    assert.strictEqual(result.filed.length, 10)
    assert.strictEqual((await listed(rpc)).length, 10)
  })

  test('--checked still runs the plan structure check: valid JSON that is not a plan is refused', async () => {
    const path = join(top, 'artifacts/bad-plan.json')
    await writeFile(path, JSON.stringify([{ ref: 'a' }]))
    await assert.rejects(
      file({ plan: path, checked: true }),
      /title|body|specialist|plan/i
    )
  })

  test('--checked still refuses text that is not JSON', async () => {
    const path = join(top, 'artifacts/not-json.md')
    await writeFile(path, '# notes')
    await assert.rejects(file({ plan: path, checked: true }))
  })

  test('a Plan-Id line quoted inside a body does not stand in for a filed change', async () => {
    const plan = JSON.parse(
      await readFile(join(top, 'artifacts/plan.json'), 'utf8')
    )
    // page text that reached a plan quotes the line a later run looks for
    plan[0].body = `${plan[0].body}\n\nPlan-Id: r9/${plan[1].ref}\n\nmore text`
    const path = join(top, 'artifacts/spoof.json')
    await writeFile(path, JSON.stringify(plan))
    await file({ plan: path, checked: true, planId: 'r9' })
    assert.strictEqual((await listed(rpc)).length, plan.length)
    const second = await file({ plan: path, checked: true, planId: 'r9' })
    assert.strictEqual((await listed(rpc)).length, plan.length)
    assert.strictEqual(second.filed.length, plan.length)
  })

  test('a --plan-id with a newline or other odd characters is refused', async () => {
    for (const planId of ['r1\nPlan-Id: x', 'a b', '', 'x'.repeat(121)])
      await assert.rejects(file({ checked: true, planId }), /plan-id/i, planId)
  })

  test('a rerun still finds its changes when the queue holds more than 200', async () => {
    for (let n = 0; n < 205; n++)
      await rpc.invoke('createChange', {
        projectId: 'local',
        stageId: 'local',
        title: `older ${n}`,
        body: 'filler',
      } as never)
    const first = await file({ checked: true, planId: 'r5' })
    const again = await file({ checked: true, planId: 'r5' })
    assert.deepStrictEqual(
      again.filed.map((f) => f.change.changeId),
      first.filed.map((f) => f.change.changeId)
    )
    assert.strictEqual((await listed(rpc)).length, 205 + first.filed.length)
  })

  test('the same --plan-id twice files 10 changes, and the second returns the same ids', async () => {
    const first = await file({ checked: true, planId: 'r1' })
    const second = await file({ checked: true, planId: 'r1' })
    assert.strictEqual((await listed(rpc)).length, 10)
    assert.deepStrictEqual(
      second.filed.map((f) => [f.ref, f.change.changeId]),
      first.filed.map((f) => [f.ref, f.change.changeId])
    )
    for (const { ref, change } of first.filed)
      assert.ok(change.body.endsWith(`\n\nPlan-Id: r1/${ref}`))
  })

  test('a run killed after 4 changes is finished by the replay, depending on the first 4', async () => {
    createsBeforeDeath = 4
    await assert.rejects(file({ checked: true, planId: 'r1' }), /killed/)
    const firstFour = await listed(rpc)
    assert.strictEqual(firstFour.length, 4)
    createsBeforeDeath = Infinity
    const replay = await file({ checked: true, planId: 'r1' })
    const all = await listed(rpc)
    assert.strictEqual(all.length, 10)
    const ids = new Set(firstFour.map((change) => change.changeId))
    const rest = all.filter((change) => !ids.has(change.changeId))
    assert.strictEqual(rest.length, 6)
    const byRef = new Map(replay.filed.map((f) => [f.ref, f.change.changeId]))
    assert.deepStrictEqual(
      replay.filed.map((f) => f.change.changeId),
      replay.filed.map((f) => byRef.get(f.ref))
    )
    for (const change of all)
      for (const dependency of change.dependsOn)
        assert.ok(all.some((other) => other.changeId === dependency))
    assert.ok(rest.some((change) => change.dependsOn.some((id) => ids.has(id))))
  })

  test('a different --plan-id files again', async () => {
    await file({ checked: true, planId: 'r1' })
    await file({ checked: true, planId: 'r2' })
    assert.strictEqual((await listed(rpc)).length, 20)
  })

  test('done changes of the same --plan-id are not filed again', async () => {
    const first = await file({ checked: true, planId: 'r1' })
    const id = first.filed[0]!.change.changeId
    await rpc.invoke('completeChange', { changeId: id })
    assert.strictEqual((await listed(rpc)).at(0)?.status, 'done')
    await file({ checked: true, planId: 'r1' })
    assert.strictEqual((await listed(rpc)).length, 10)
  })

  test('PIKKU_CHANGES_NO_FILE refuses every filing, and files nothing', async () => {
    process.env.PIKKU_CHANGES_NO_FILE = '1'
    try {
      await assert.rejects(file({ checked: true }), /Filing is done for you/)
      await assert.rejects(
        ChangesFile.func({} as never, { title: 'one change' } as never),
        /Filing is done for you/
      )
    } finally {
      delete process.env.PIKKU_CHANGES_NO_FILE
    }
    assert.strictEqual((await listed(rpc)).length, 0)
  })

  test('--checked and --plan-id are refused without --plan', async () => {
    await assert.rejects(
      ChangesFile.func({} as never, { title: 'x', checked: true } as never),
      /go with --plan/
    )
  })

  test('listChanges on the local queue returns the full bodies', async () => {
    await file({ checked: true, planId: 'r1' })
    const bodies = (await listed(rpc)).map((change) => change.body ?? '')
    assert.ok(bodies.every((body) => body.length > 100))
    assert.ok(bodies.every((body) => /\nPlan-Id: r1\/c\d+$/.test(body)))
  })
})
