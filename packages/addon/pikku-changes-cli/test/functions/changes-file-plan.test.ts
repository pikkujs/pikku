import { afterEach, beforeEach, describe, test } from 'node:test'
import assert from 'node:assert'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { ChangesFile } from '../../src/functions/changes-file.function.js'
import { localChangesRPC, localStorePath } from '../../src/lib/changes-local.js'
import {
  registerChangesBackend,
  resetChangesBackends,
} from '../../src/lib/context.js'
import { git } from '@pikku/cli/addon-support'
import { removeThrowaways } from '../lib/test-support.js'
import { wildwomanProject } from '../lib/wildwoman.js'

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
  top = await wildwomanProject('b83b2adb')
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

const markers = async () => {
  const common = (await git(['rev-parse', '--git-common-dir'], top)).trim()
  const dir = common.startsWith('/') ? common : join(top, common)
  return [
    'pikku-changes-evidence.json',
    'pikku-changes-plan-shape.json',
  ].filter((name) => existsSync(join(dir, name)))
}

describe('changes file --checked --plan-id', () => {
  test('--checked files the plan and leaves no evidence or shape marker', async () => {
    const result = await file({ checked: true })
    assert.strictEqual(result.filed.length, 10)
    assert.strictEqual((await listed(rpc)).length, 10)
    assert.deepStrictEqual(await markers(), [])
  })

  test('without --checked the plan is checked and a marker is left', async () => {
    await assert.rejects(file({}), /evidence|shape/)
    assert.notDeepStrictEqual(await markers(), [])
  })

  test('--checked still refuses an invalid plan', async () => {
    await assert.rejects(
      file({ checked: true, plan: join(top, 'knowledge/site/index.md') }),
      /The plan was not filed/
    )
    assert.strictEqual((await listed(rpc)).length, 0)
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
