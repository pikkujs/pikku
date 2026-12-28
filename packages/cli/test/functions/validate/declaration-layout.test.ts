import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { declarationLayout } from '../../../src/functions/validate/checks/declaration-layout.check.js'
import { CheckProjects } from '../../../src/functions/validate/check-projects.js'

async function review(sources: Record<string, string>) {
  const dir = await mkdtemp(join(tmpdir(), 'pikku-layout-'))
  try {
    await writeFile(join(dir, 'pikku.config.json'), '{}')
    for (const [path, source] of Object.entries(sources)) {
      const file = join(dir, 'src', path)
      await mkdir(dirname(file), { recursive: true })
      await writeFile(file, source)
    }
    const projects = new CheckProjects()
    assert.equal(await projects.applies(declarationLayout, dir, {}), true)
    return await projects.run(declarationLayout, dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

const func =
  "import {pikkuFunc as f} from '#pikku/addon/function'; export const read=f<string,number>({})"
const workflow =
  "import {pikkuWorkflowFunc as f} from '#pikku/workflow'; export const load=f({})"
const system =
  "import * as p from '@pikku/core/primitive'; export const read=p.defineSystem({})"

test('accepts declarations in their own nested directories and leaves helpers and tests alone', async () => {
  assert.deepEqual(
    await review({
      'functions/tasks/read.function.ts': func,
      'functions/tasks/read.test.ts': 'export const helper = true',
      'wirings/load.workflow.ts': workflow,
      'agents/ask.agent.ts':
        "import {pikkuAgent} from '#pikku/agent'; export const ask=pikkuAgent({})",
      'permissions/job.permission.ts':
        "import {pikkuPermission} from '#pikku/auth';export const job=pikkuPermission({})",
      'systems/read.system.ts': system,
      'lib/text.ts': 'export const word="pikkuFunc()"',
    }),
    []
  )
})
test('reports the declared kind and destination despite a plausible name or alias', async () => {
  const issues = await review({
    'functions/a/read.ts': func,
    'functions/load.function.ts': workflow,
    'functions/load.workflow.ts': workflow,
    'functions/other.function.ts': system,
    'lib/read.function.ts': func,
    'functions/agent.ts':
      "import {pikkuAgent} from '#pikku/agent';export const a=pikkuAgent({})",
  })
  assert.equal(issues.length, 6)
  assert.ok(issues.every((f) => f.severity === 'error'))
  assert.equal(
    issues.filter((f) => f.fixHint?.includes('wirings/<name>.workflow.ts'))
      .length,
    2
  )
  assert.equal(
    issues.filter((f) => f.fixHint?.includes('systems/<name>.system.ts'))
      .length,
    1
  )
})
test('rejects empty, helper-only, misleading and mixed function files', async () => {
  const issues = await review({
    'functions/a.ts': '',
    'functions/b.function.ts':
      '// pikkuFunc({})\nexport const x="pikkuFunc({})"',
    'functions/c.function.ts':
      "import {pikkuFunc} from './other';export const x=pikkuFunc()",
    'functions/d.function.ts':
      func +
      ";import {pikkuAgent} from '#pikku/agent';export const a=pikkuAgent({})",
  })
  assert.equal(issues.length, 4)
  assert.ok(issues.some((f) => f.fixHint?.includes('agents/')))
})

test('checks top-level bindings by import identity, ignoring nested calls', async () => {
  const http = "import {wireHTTP as bind} from '#pikku/http'; bind({})"
  const queue =
    "import * as jobs from '#pikku/addon/queue'; jobs.wireQueueWorker({})"
  const issues = await review({
    'wirings/items.http.ts': http,
    'wirings/jobs.queue.ts': queue,
    'wirings/items.queue.ts': http,
    'lib/worker.queue.ts': queue,
    'lib/other.ts':
      "import {wireHTTP} from '#pikku/http'; function nested(){wireHTTP({})}",
  })
  assert.equal(issues.length, 2)
  assert.ok(issues.some((f) => f.fixHint?.includes('wirings/<name>.http.ts')))
  assert.ok(issues.some((f) => f.fixHint?.includes('wirings/<name>.queue.ts')))
})

test('a class belongs in src/services/<name>.service.ts, exported or not', async () => {
  const issues = await review({
    'services/mail.service.ts': 'export class Mail {}',
    'services/billing/invoices.service.ts': 'export default class Invoices {}',
    'services/store.ts': 'export class Store {}',
    'teams.service.ts': 'export abstract class Teams {}',
    'lib/queue.ts': 'class Queue {}\nexport const queue = new Queue()',
    'lib/clock.ts': 'export const Clock = class { now() {} }',
    'functions/cart.ts': 'export class Cart {}',
  })
  assert.deepEqual(issues.map((f) => f.message.split(' ')[0]).sort(), [
    'src/functions/cart.ts',
    'src/lib/clock.ts',
    'src/lib/queue.ts',
    'src/services/store.ts',
    'src/teams.service.ts',
  ])
  assert.ok(issues.every((f) => f.severity === 'error'))
  assert.ok(
    issues.every((f) => f.fixHint?.includes('src/services/<name>.service.ts'))
  )
})

test('an error, a React component and a described class are not services', async () => {
  assert.deepEqual(
    await review({
      'errors.ts':
        "import {NotFoundError} from '@pikku/core/errors'; export class NoCart extends NotFoundError {}\nclass Refused extends Error {}",
      'Boundary.tsx':
        "import * as React from 'react'; export class Boundary extends React.Component<{a:string}> {}",
      'Plain.tsx':
        "import {Component} from 'react'; export class Plain extends Component {}",
      'lib/socket.ts':
        'declare class Socket {}\nexport const word = "class X {}"',
      'lib/mail.test.ts': 'class FakeMail {}',
    }),
    []
  )
})

test('a type file belongs in a types folder, unless it is generated', async () => {
  const issues = await review({
    'application-types.d.ts': 'export interface Config {}',
    'lib/connectors.d.ts': 'export declare const names: string[]',
    'types/application-types.d.ts': 'export interface Config {}',
    'lib/db.gen.d.ts': 'export interface DB {}',
    'lib/names.ts': 'export type Name = string',
  })
  assert.deepEqual(issues.map((f) => f.message.split(' ')[0]).sort(), [
    'src/application-types.d.ts',
    'src/lib/connectors.d.ts',
  ])
  assert.ok(issues.every((f) => f.severity === 'error'))
})
